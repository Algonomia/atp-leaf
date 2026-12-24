#include "cmaes.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <numeric>
#include <stdexcept>

#include <Eigen/Eigenvalues>

namespace atp {

namespace {

constexpr double INF = std::numeric_limits<double>::infinity();

// Termination thresholds (tutorial, appendix B).
constexpr double TOL_FUN = 1e-11;
constexpr double TOL_FUN_HIST = 1e-12;
constexpr double TOL_X = 1e-11;
constexpr double TOL_UP_SIGMA = 1e20;
constexpr double MAX_CONDITION = 1e14;
constexpr int FLAT_GENERATIONS = 10; // consecutive broad ties without a new best
constexpr std::size_t STAGNATION_MAX = 20000;

// State layout version (state() / Cmaes(state)).
constexpr double STATE_MAGIC = 0x41544d43; // "ATMC"
constexpr double STATE_VERSION = 2; // v1 counted partial ties and could retain a non-finite winner

std::uint64_t splitmix64(std::uint64_t &x) {
    std::uint64_t z = (x += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
}

std::uint64_t rotl(std::uint64_t x, int k) {
    return (x << k) | (x >> (64 - k));
}

double median(std::vector<double> values) {
    const std::size_t middle = values.size() / 2;
    std::nth_element(values.begin(), values.begin() + static_cast<long>(middle), values.end());
    double upper = values[middle];
    if (values.size() % 2 == 1) {
        return upper;
    }
    return (*std::max_element(values.begin(), values.begin() + static_cast<long>(middle)) + upper) / 2;
}

// max - min, 0 when equal (infinite values included).
double spread(double min, double max) {
    return min == max ? 0 : max - min;
}

void push_limited(std::vector<double> &history, double value, std::size_t limit) {
    history.push_back(value);
    if (history.size() > limit) {
        history.erase(history.begin(), history.begin() + static_cast<long>(history.size() - limit));
    }
}

// Flat writer and reader for state().
class Writer {
public:
    void put(double value) { data.push_back(value); }
    void put_u64(std::uint64_t value) {
        put(static_cast<double>(value & 0xffffffffULL));
        put(static_cast<double>(value >> 32));
    }
    void put(const Eigen::Ref<const Mat> &values) {
        data.insert(data.end(), values.data(), values.data() + values.size());
    }
    void put_list(const std::vector<double> &values) {
        put(static_cast<double>(values.size()));
        data.insert(data.end(), values.begin(), values.end());
    }
    std::vector<double> data;
};

class Reader {
public:
    explicit Reader(const std::vector<double> &data) : _data(data) {}
    double get() {
        if (_at >= _data.size()) {
            throw std::invalid_argument("truncated state");
        }
        return _data[_at++];
    }
    long long get_count(long long max) {
        const double value = get();
        if (!(value >= 0 && value <= static_cast<double>(max) && value == std::floor(value))) {
            throw std::invalid_argument("invalid state");
        }
        return static_cast<long long>(value);
    }
    std::uint64_t get_u64() {
        const auto low = static_cast<std::uint64_t>(get_count(0xffffffffLL));
        const auto high = static_cast<std::uint64_t>(get_count(0xffffffffLL));
        return low | (high << 32);
    }
    void get(Mat &values, long rows, long cols) {
        if (static_cast<std::size_t>(rows) > (_data.size() - _at) / cols) {
            throw std::invalid_argument("truncated matrix");
        }
        values.resize(rows, cols);
        for (long i = 0; i < values.size(); i++) {
            values.data()[i] = get();
        }
    }
    void get(Vec &values, long rows) {
        values.resize(rows);
        for (long i = 0; i < rows; i++) {
            values[i] = get();
        }
    }
    std::vector<double> get_list(std::size_t max) {
        const auto size = static_cast<std::size_t>(get_count(static_cast<long long>(max)));
        std::vector<double> values(size);
        for (double &value : values) {
            value = get();
        }
        return values;
    }
    bool done() const { return _at == _data.size(); }

private:
    const std::vector<double> &_data;
    std::size_t _at = 0;
};

} // namespace

Random::Random(std::uint64_t seed) {
    for (std::uint64_t &word : s) {
        word = splitmix64(seed);
    }
}

std::uint64_t Random::next() {
    const std::uint64_t result = rotl(s[1] * 5, 7) * 9;
    const std::uint64_t t = s[1] << 17;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 45);
    return result;
}

double Random::uniform() {
    return static_cast<double>(next() >> 11) * 0x1.0p-53;
}

double Random::normal() {
    if (has_spare) {
        has_spare = false;
        return spare;
    }
    double u, v, q;
    do {
        u = 2 * uniform() - 1;
        v = 2 * uniform() - 1;
        q = u * u + v * v;
    } while (q >= 1 || q == 0);
    const double factor = std::sqrt(-2 * std::log(q) / q);
    spare = v * factor;
    has_spare = true;
    return u * factor;
}

// Margins of the quadratic parts: 0.05 (1 + |bound|), at most half the width.
namespace {
constexpr double LOWER = 0, UPPER = 1;
constexpr double AL = 0.05 * (1 + LOWER);
constexpr double AU = 0.05 * (1 + UPPER);
constexpr double START = LOWER - AL; // where y = LOWER, slope 0
constexpr double END = UPPER + AU;   // where y = UPPER, slope 0
} // namespace

double UnitBounds::to_bounds(double x) {
    // Periodic: [START, END] then mirrored back.
    const double period = 2 * (END - START);
    double t = std::fmod(x - START, period);
    if (t < 0) {
        t += period;
    }
    x = START + t;
    if (x > END) {
        x = 2 * END - x;
    }
    if (x < LOWER + AL) {
        return LOWER + (x - START) * (x - START) / (4 * AL);
    }
    if (x > UPPER - AU) {
        return UPPER - (x - END) * (x - END) / (4 * AU);
    }
    return x;
}

double UnitBounds::from_bounds(double y) {
    if (y < LOWER + AL) {
        return START + 2 * std::sqrt(AL * std::max(0.0, y - LOWER));
    }
    if (y > UPPER - AU) {
        return END - 2 * std::sqrt(AU * std::max(0.0, UPPER - y));
    }
    return y;
}

Cmaes::Cmaes(const std::vector<double> &x0, double sigma0, std::uint64_t seed)
    : _n(static_cast<int>(x0.size())), _lambda(4 + static_cast<int>(std::floor(3 * std::log(static_cast<double>(x0.size()))))),
      _best_value(INF), _random(seed) {
    if (_n < 1) {
        throw std::invalid_argument("x0 is empty");
    }
    if (!(sigma0 > 0) || !std::isfinite(sigma0)) {
        throw std::invalid_argument("sigma0 must be positive");
    }
    set_parameters();
    _mean.resize(_n);
    for (int i = 0; i < _n; i++) {
        if (!(x0[i] >= 0 && x0[i] <= 1)) {
            throw std::invalid_argument("x0 must be in [0, 1]");
        }
        _mean[i] = UnitBounds::from_bounds(x0[i]);
    }
    _sigma = _sigma0 = sigma0;
    _c = Mat::Identity(_n, _n);
    _b = Mat::Identity(_n, _n);
    _d = Vec::Ones(_n);
    _pc = Vec::Zero(_n);
    _ps = Vec::Zero(_n);
    _best_x = Vec::Constant(_n, std::numeric_limits<double>::quiet_NaN());
}

void Cmaes::set_parameters() {
    const double n = _n;
    const int lambda = _lambda;
    _mu = lambda / 2;
    // Preliminary weights ln((lambda + 1) / 2) - ln(i): positive for the mu best, negative for the others.
    Vec raw(lambda);
    for (int i = 0; i < lambda; i++) {
        raw[i] = std::log((lambda + 1) / 2.0) - std::log(i + 1.0);
    }
    const auto positive = raw.head(_mu);
    const auto negative = raw.tail(lambda - _mu);
    _mueff = positive.sum() * positive.sum() / positive.squaredNorm();
    const double mueff_minus = negative.squaredNorm() > 0 ? negative.sum() * negative.sum() / negative.squaredNorm() : 0;

    const double alpha_cov = 2;
    _cc = (4 + _mueff / n) / (n + 4 + 2 * _mueff / n);
    _cs = (_mueff + 2) / (n + _mueff + 5);
    _c1 = alpha_cov / ((n + 1.3) * (n + 1.3) + _mueff);
    _cmu = std::min(1 - _c1, alpha_cov * (0.25 + _mueff + 1 / _mueff - 2) / ((n + 2) * (n + 2) + alpha_cov * _mueff / 2));
    _damps = 1 + 2 * std::max(0.0, std::sqrt((_mueff - 1) / (n + 1)) - 1) + _cs;
    _chi_n = std::sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

    // Final weights: positive ones sum to 1; negative ones scaled so that C stays positive definite.
    const double alpha_mu = 1 + _c1 / _cmu;
    const double alpha_mueff = 1 + 2 * mueff_minus / (_mueff + 2);
    const double alpha_posdef = (1 - _c1 - _cmu) / (n * _cmu);
    const double negative_scale = std::min({alpha_mu, alpha_mueff, alpha_posdef});
    const double positive_sum = positive.sum();
    const double negative_sum = -negative.sum();
    _weights.resize(lambda);
    for (int i = 0; i < lambda; i++) {
        _weights[i] = raw[i] >= 0 ? raw[i] / positive_sum : raw[i] * negative_scale / negative_sum;
    }
    _weights_sum = _weights.sum();

    // Eigendecomposition every max(1, 1 / (10 n (c1 + cmu))) generations.
    _eigen_gap = std::max(1LL, static_cast<long long>(std::floor(1 / (10 * n * (_c1 + _cmu)))));
    _history_length = 10 + static_cast<int>(std::ceil(30 * n / lambda));
    _expansion_rank = static_cast<int>(std::ceil(0.1 + lambda / 4.0)) - 1;
}

const Mat &Cmaes::ask() {
    _z.resize(_n, _lambda);
    for (int k = 0; k < _lambda; k++) {
        for (int i = 0; i < _n; i++) {
            _z(i, k) = _random.normal();
        }
    }
    // y = B D z ~ N(0, C); x = m + sigma y.
    _y.noalias() = _b * (_d.asDiagonal() * _z);
    _candidates.resize(_n, _lambda);
    for (int k = 0; k < _lambda; k++) {
        for (int i = 0; i < _n; i++) {
            _candidates(i, k) = UnitBounds::to_bounds(_mean[i] + _sigma * _y(i, k));
        }
    }
    _pending = true;
    return _candidates;
}

void Cmaes::tell(const double *told) {
    if (!_pending) {
        throw std::logic_error("tell() without ask()");
    }
    _pending = false;
    std::vector<double> values(told, told + _lambda);
    for (double &value : values) {
        if (!std::isfinite(value)) {
            value = INF;
        }
    }
    std::vector<int> order(_lambda);
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&values](int a, int b) { return values[a] < values[b]; });

    const double generation_best = values[order[0]];
    const bool improved = generation_best < _best_value;
    if (improved) {
        _best_value = generation_best;
        _best_x = _candidates.col(order[0]);
    }

    // Recombination: y_w = sum of the mu best y weighted; z_w likewise (C^-1/2 y = B z).
    Vec yw = Vec::Zero(_n);
    Vec zw = Vec::Zero(_n);
    for (int i = 0; i < _mu; i++) {
        yw += _weights[i] * _y.col(order[i]);
        zw += _weights[i] * _z.col(order[i]);
    }
    _mean += _sigma * yw;

    // Step-size path and step size.
    _ps = (1 - _cs) * _ps + std::sqrt(_cs * (2 - _cs) * _mueff) * (_b * zw);
    const double ps_norm = _ps.norm();
    const double ps_correction = std::sqrt(1 - std::pow(1 - _cs, 2.0 * static_cast<double>(_generation + 1)));
    const bool hsig = ps_norm / ps_correction < (1.4 + 2 / (_n + 1.0)) * _chi_n;

    // Covariance: rank-one (evolution path) and rank-lambda with negative weights; a negative weight is
    // rescaled by n / |C^-1/2 y|^2 = n / |z|^2, so that long unsuccessful steps do not dominate.
    _pc = (1 - _cc) * _pc + (hsig ? std::sqrt(_cc * (2 - _cc) * _mueff) : 0.0) * yw;
    Mat sorted_y(_n, _lambda);
    Vec rank_weights(_lambda);
    for (int i = 0; i < _lambda; i++) {
        sorted_y.col(i) = _y.col(order[i]);
        const double weight = _weights[i];
        rank_weights[i] = weight >= 0 ? weight : weight * _n / std::max(_z.col(order[i]).squaredNorm(), 1e-300);
    }
    const double lost_variance = hsig ? 0.0 : _cc * (2 - _cc);
    _c *= 1 + _c1 * lost_variance - _c1 - _cmu * _weights_sum;
    _c.noalias() += _c1 * _pc * _pc.transpose();
    _c.noalias() += _cmu * sorted_y * rank_weights.asDiagonal() * sorted_y.transpose();

    _sigma *= std::exp(std::min(1.0, (_cs / _damps) * (ps_norm / _chi_n - 1)));

    // Rounding can tie a few leaders. Expand the step to explore other grid points, but
    // count a plateau only when the tie extends to the 75th percentile and progress stalls.
    if (generation_best == values[order[_expansion_rank]]) {
        _sigma *= std::exp(0.2 + _cs / _damps);
    }
    const bool broad_tie = generation_best == values[order[3 * _lambda / 4]];
    _flat_generations = !improved && broad_tie ? _flat_generations + 1 : 0;

    _generation++;
    _evaluations += _lambda;
    push_limited(_best_history, generation_best, static_cast<std::size_t>(_history_length));
    std::vector<double> sorted_values(_lambda);
    for (int i = 0; i < _lambda; i++) {
        sorted_values[i] = values[order[i]];
    }
    push_limited(_stagnation_best, generation_best, STAGNATION_MAX);
    push_limited(_stagnation_median, median(sorted_values), STAGNATION_MAX);
    _last_range = spread(sorted_values.front(), sorted_values.back());

    if (_generation - _eigen_generation >= _eigen_gap) {
        update_eigensystem();
    }
}

void Cmaes::update_eigensystem() {
    _c = _c.selfadjointView<Eigen::Upper>();
    const Eigen::SelfAdjointEigenSolver<Mat> solver(_c);
    Vec eigenvalues = solver.eigenvalues();
    // Rounding may leave tiny or negative eigenvalues: floor them relative to the largest.
    const double floor = std::max(eigenvalues.maxCoeff(), 0.0) * 1e-20 + std::numeric_limits<double>::min();
    eigenvalues = eigenvalues.cwiseMax(floor);
    _b = solver.eigenvectors();
    _d = eigenvalues.cwiseSqrt();
    _eigen_generation = _generation;
}

Stop Cmaes::stop() const {
    if (_generation == 0) {
        return Stop::NONE;
    }
    const auto [history_min, history_max] = std::minmax_element(_best_history.begin(), _best_history.end());
    const double history_range = spread(*history_min, *history_max);
    // Both over the last 10 + 30 n / lambda generations.
    const bool full_history = _best_history.size() >= static_cast<std::size_t>(_history_length);
    if (full_history && std::max(history_range, _last_range) < TOL_FUN) {
        return Stop::TOLFUN;
    }
    if (full_history && history_range < TOL_FUN_HIST) {
        return Stop::TOLFUNHIST;
    }
    bool small = true;
    for (int i = 0; i < _n && small; i++) {
        small = _sigma * std::max(std::abs(_pc[i]), std::sqrt(_c(i, i))) < TOL_X;
    }
    if (small) {
        return Stop::TOLX;
    }
    if (_sigma / _sigma0 > TOL_UP_SIGMA * _d.maxCoeff()) {
        return Stop::TOLUPSIGMA;
    }
    const double ratio = _d.maxCoeff() / _d.minCoeff();
    if (ratio * ratio > MAX_CONDITION) {
        return Stop::CONDITIONCOV;
    }
    const int axis = static_cast<int>(_generation % _n);
    bool unchanged = true;
    for (int i = 0; i < _n && unchanged; i++) {
        unchanged = _mean[i] == _mean[i] + 0.1 * _sigma * _d[axis] * _b(i, axis);
    }
    if (unchanged) {
        return Stop::NOEFFECTAXIS;
    }
    for (int i = 0; i < _n; i++) {
        if (_mean[i] == _mean[i] + 0.2 * _sigma * std::sqrt(_c(i, i))) {
            return Stop::NOEFFECTCOORD;
        }
    }
    if (_flat_generations >= FLAT_GENERATIONS) {
        return Stop::TOLFLATFITNESS;
    }
    // Stagnation: over the last 20% of the generations (at least 120 + 30 n / lambda), the median of the
    // most recent 30% of the best and median values is not better than the median of the oldest 30%.
    const double minimum = 120 + 30.0 * _n / _lambda;
    if (static_cast<double>(_generation) > minimum) {
        const auto window = static_cast<std::size_t>(
            std::min(static_cast<double>(_stagnation_best.size()), std::max(minimum, 0.2 * static_cast<double>(_generation))));
        const auto part = std::max<std::size_t>(1, static_cast<std::size_t>(0.3 * static_cast<double>(window)));
        const auto stalled = [window, part](const std::vector<double> &history) {
            const auto first = history.end() - static_cast<long>(window);
            return median({history.end() - static_cast<long>(part), history.end()}) >= median({first, first + static_cast<long>(part)});
        };
        if (stalled(_stagnation_best) && stalled(_stagnation_median)) {
            return Stop::TOLSTAGNATION;
        }
    }
    return Stop::NONE;
}

std::vector<double> Cmaes::state() const {
    if (_pending) {
        throw std::logic_error("state() between ask() and tell()");
    }
    Writer out;
    out.put(STATE_MAGIC);
    out.put(STATE_VERSION);
    out.put(_n);
    out.put(_lambda);
    out.put(_sigma);
    out.put(_sigma0);
    out.put(static_cast<double>(_generation));
    out.put(static_cast<double>(_eigen_generation));
    out.put(static_cast<double>(_evaluations));
    out.put(_flat_generations);
    out.put(_best_value);
    out.put(_last_range);
    out.put(_best_x);
    out.put(_mean);
    out.put(_pc);
    out.put(_ps);
    out.put(_c);
    out.put(_b);
    out.put(_d);
    for (const std::uint64_t word : _random.s) {
        out.put_u64(word);
    }
    out.put(_random.has_spare ? 1 : 0);
    out.put(_random.spare);
    out.put_list(_best_history);
    out.put_list(_stagnation_best);
    out.put_list(_stagnation_median);
    return out.data;
}

Cmaes::Cmaes(const std::vector<double> &state) : _n(0), _lambda(0), _best_value(INF) {
    Reader in(state);
    if (in.get() != STATE_MAGIC || in.get() != STATE_VERSION) {
        throw std::invalid_argument("not a search state");
    }
    _n = static_cast<int>(in.get_count(100000));
    _lambda = static_cast<int>(in.get_count(100000));
    if (_n < 1 || _lambda != 4 + static_cast<int>(std::floor(3 * std::log(static_cast<double>(_n))))) {
        throw std::invalid_argument("invalid state");
    }
    set_parameters();
    _sigma = in.get();
    _sigma0 = in.get();
    _generation = in.get_count(1LL << 52);
    _eigen_generation = in.get_count(_generation);
    _evaluations = in.get_count(1LL << 52);
    _flat_generations = static_cast<int>(in.get_count(1LL << 30));
    _best_value = in.get();
    _last_range = in.get();
    in.get(_best_x, _n);
    in.get(_mean, _n);
    in.get(_pc, _n);
    in.get(_ps, _n);
    in.get(_c, _n, _n);
    in.get(_b, _n, _n);
    in.get(_d, _n);
    for (std::uint64_t &word : _random.s) {
        word = in.get_u64();
    }
    _random.has_spare = in.get_count(1) == 1;
    _random.spare = in.get();
    _best_history = in.get_list(static_cast<std::size_t>(_history_length));
    _stagnation_best = in.get_list(STAGNATION_MAX);
    _stagnation_median = in.get_list(STAGNATION_MAX);

    const auto require_valid = [](bool valid) {
        if (!valid) {
            throw std::invalid_argument("invalid state");
        }
    };
    require_valid(in.done());

    const auto is_valid_sigma = [](double sigma) { return sigma > 0 && std::isfinite(sigma); };
    require_valid(is_valid_sigma(_sigma) && is_valid_sigma(_sigma0));

    const bool consistent_counters = _evaluations == _generation * _lambda && _flat_generations <= _generation;
    require_valid(consistent_counters);

    // stop() reads both histories whenever a generation has been evaluated.
    const auto history_size = [this](long long limit) { return static_cast<std::size_t>(std::min(_generation, limit)); };
    const bool complete_history = _best_history.size() == history_size(_history_length) &&
                                  _stagnation_best.size() == history_size(STAGNATION_MAX) &&
                                  _stagnation_best.size() == _stagnation_median.size();
    require_valid(complete_history && _last_range >= 0);

    const bool finite_mean_and_paths = _mean.allFinite() && _pc.allFinite() && _ps.allFinite();
    require_valid(finite_mean_and_paths);
    const bool valid_covariance = _c.allFinite() && _b.allFinite() && _d.allFinite() && _d.minCoeff() > 0;
    require_valid(valid_covariance);

    const bool valid_random_state = std::isfinite(_random.spare) &&
                                    (_random.s[0] | _random.s[1] | _random.s[2] | _random.s[3]);
    require_valid(valid_random_state);

    if (_generation > 0) {
        const double recent_best = *std::min_element(_stagnation_best.begin(), _stagnation_best.end());
        if (_best_value > recent_best || (_generation <= static_cast<long long>(STAGNATION_MAX) && _best_value != recent_best)) {
            throw std::invalid_argument("invalid state");
        }
    }
    if (_best_value == INF) {
        if (!_best_x.array().isNaN().all()) {
            throw std::invalid_argument("invalid state");
        }
    } else if (_generation == 0 || !std::isfinite(_best_value) || !_best_x.allFinite() ||
               _best_x.minCoeff() < 0 || _best_x.maxCoeff() > 1) {
        throw std::invalid_argument("invalid state");
    }
}

} // namespace atp
