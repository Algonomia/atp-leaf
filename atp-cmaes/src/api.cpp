// C API for the WebAssembly module (see index.js). Errors (invalid arguments or state) give a null
// handle or a negative result; nothing throws across the boundary.
#include <cstdint>
#include <cstring>
#include <exception>
#include <memory>
#include <vector>

#include "cmaes.hpp"

using atp::Cmaes;

extern "C" {

// x0: n values in [0, 1]; seed: two 32-bit halves.
Cmaes *atp_cmaes_create(int n, const double *x0, double sigma0, unsigned int seed_low, unsigned int seed_high) {
    try {
        const std::uint64_t seed = static_cast<std::uint64_t>(seed_low) | (static_cast<std::uint64_t>(seed_high) << 32);
        return new Cmaes(std::vector<double>(x0, x0 + n), sigma0, seed);
    } catch (const std::exception &) {
        return nullptr;
    }
}

Cmaes *atp_cmaes_restore(const double *state, int length) {
    try {
        return new Cmaes(std::vector<double>(state, state + length));
    } catch (const std::exception &) {
        return nullptr;
    }
}

void atp_cmaes_destroy(Cmaes *search) {
    delete search;
}

int atp_cmaes_dimension(Cmaes *search) {
    return search->dimension();
}

int atp_cmaes_lambda(Cmaes *search) {
    return search->lambda();
}

// lambda candidates (n values each, in [0, 1]) to out, candidate after candidate.
void atp_cmaes_ask(Cmaes *search, double *out) {
    const atp::Mat &candidates = search->ask();
    std::memcpy(out, candidates.data(), sizeof(double) * static_cast<std::size_t>(candidates.size()));
}

// The lambda values of the candidates last asked, in their order. -1 without a pending ask.
int atp_cmaes_tell(Cmaes *search, const double *values) {
    try {
        search->tell(values);
        return 0;
    } catch (const std::exception &) {
        return -1;
    }
}

// 0 to go on, otherwise the termination criterion met (atp::Stop).
int atp_cmaes_stop(Cmaes *search) {
    return static_cast<int>(search->stop());
}

// The best candidate told so far to out (n values); returns its value.
double atp_cmaes_best(Cmaes *search, double *out) {
    std::memcpy(out, search->best_x().data(), sizeof(double) * static_cast<std::size_t>(search->dimension()));
    return search->best_value();
}

double atp_cmaes_evaluations(Cmaes *search) {
    return static_cast<double>(search->evaluations());
}

double atp_cmaes_iterations(Cmaes *search) {
    return static_cast<double>(search->iterations());
}

// The state's length (doubles); -1 between ask and tell.
int atp_cmaes_state_size(Cmaes *search) {
    try {
        return static_cast<int>(search->state().size());
    } catch (const std::exception &) {
        return -1;
    }
}

void atp_cmaes_state(Cmaes *search, double *out) {
    const std::vector<double> state = search->state();
    std::memcpy(out, state.data(), sizeof(double) * state.size());
}

} // extern "C"
