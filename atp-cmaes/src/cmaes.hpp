// CMA-ES with active covariance update, on the unit cube [0, 1]^n, driven one generation at a time:
// ask the candidates, evaluate them elsewhere, tell their values (minimized).
//
// Written from N. Hansen, "The CMA Evolution Strategy: A Tutorial" (arXiv:1604.00772): default
// parameters (table 1), sampling, recombination, step-size control, rank-one and rank-mu update with
// negative weights (algorithm summary), lazy eigendecomposition and termination criteria (appendix B).
// Bounds: the search runs unbounded; each candidate is mapped into [0, 1] by a piecewise linear and
// quadratic, periodic transformation, so every candidate is feasible and nothing is resampled.
#pragma once

#include <cstdint>
#include <vector>

#include <Eigen/Core>

namespace atp {

using Vec = Eigen::VectorXd;
using Mat = Eigen::MatrixXd;

// xoshiro256** (Blackman and Vigna) seeded with splitmix64; normal deviates by the polar method.
class Random {
public:
    explicit Random(std::uint64_t seed = 1);
    double uniform(); // [0, 1)
    double normal();

    std::uint64_t s[4];
    bool has_spare = false;
    double spare = 0;

private:
    std::uint64_t next();
};

// [0, 1] <- R, identity on [al, 1 - au], quadratic up to each bound, then mirrored (periodic).
class UnitBounds {
public:
    static double to_bounds(double x);
    static double from_bounds(double y); // the inverse on [0, 1]
};

enum class Stop : int {
    NONE = 0,
    TOLFUN = 1,
    TOLFUNHIST = 2,
    TOLX = 3,
    TOLUPSIGMA = 4,
    CONDITIONCOV = 5,
    NOEFFECTAXIS = 6,
    NOEFFECTCOORD = 7,
    TOLSTAGNATION = 8,
    TOLFLATFITNESS = 9,
};

class Cmaes {
public:
    // x0 in [0, 1]^n; sigma0 relative to the unit cube.
    Cmaes(const std::vector<double> &x0, double sigma0, std::uint64_t seed);
    // From state(); throws std::invalid_argument when it is not one.
    explicit Cmaes(const std::vector<double> &state);

    int dimension() const { return _n; }
    int lambda() const { return _lambda; }
    long long evaluations() const { return _evaluations; }
    long long iterations() const { return _generation; }

    // lambda candidates in [0, 1]^n, one per column.
    const Mat &ask();
    // Their values, in their order; all non-finite values count as +infinity.
    void tell(const double *values);
    Stop stop() const;
    // The best candidate told so far (in [0, 1]^n) and its value (+infinity before any finite value).
    const Vec &best_x() const { return _best_x; }
    double best_value() const { return _best_value; }

    // The whole search, to resume it exactly (between a tell and the next ask).
    std::vector<double> state() const;

private:
    void set_parameters();
    void update_eigensystem();

    // Strategy parameters (from n and lambda).
    int _n;
    int _lambda;
    int _mu = 0;
    Vec _weights;
    double _weights_sum = 0;
    double _mueff = 0;
    double _cc = 0, _cs = 0, _c1 = 0, _cmu = 0, _damps = 0, _chi_n = 0;
    long long _eigen_gap = 1;
    int _history_length = 0;
    int _expansion_rank = 0;

    // State.
    Vec _mean; // unbounded (genotype)
    double _sigma = 0;
    double _sigma0 = 0;
    Mat _c;
    Mat _b;
    Vec _d; // square roots of the eigenvalues of C
    Vec _pc;
    Vec _ps;
    long long _generation = 0;
    long long _eigen_generation = 0;
    long long _evaluations = 0;
    int _flat_generations = 0;
    Vec _best_x;
    double _best_value;
    std::vector<double> _best_history;   // best value of each generation (last _history_length)
    std::vector<double> _stagnation_best; // best and median value of each generation (last 20000)
    std::vector<double> _stagnation_median;
    double _last_range = 0; // range of the last generation's values
    Random _random;

    // The generation asked and not told yet.
    bool _pending = false;
    Mat _z;
    Mat _y;
    Mat _candidates;
};

} // namespace atp
