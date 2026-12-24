//
// Created by hang on 4/17/26.
//
#include "universal_utils/unit_utils.hpp"

namespace aim::algorithm
{
    int mps_to_rpm(const double mps, const double wheel_radius, const double reduction_ratio)
    {
        return static_cast<int>(60.f * mps / (2. * M_PI * wheel_radius) * reduction_ratio);
    }

    int dps_to_rpm(const double dps)
    {
        return static_cast<int>(dps * 60.f / 360.f);
    }

    float calculate_difference_in_rad(const float current_angle, const float target_angle)
    {
        const float clockwise_difference = fmod((target_angle - current_angle + 2 * M_PI), (2 * M_PI));
        const float counterclockwise_difference = fmod((current_angle - target_angle + 2 * M_PI), (2 * M_PI));
        if (clockwise_difference <= counterclockwise_difference)
        {
            return clockwise_difference;
        }
        else
        {
            return -counterclockwise_difference;
        }
    }

    float normalize_angle(const float original_rad)
    {
        if (const float rad = std::fmod(original_rad, 2.0 * M_PI);
            rad < 0)
        {
            return rad + 2.0 * M_PI;
        }
        else
        {
            return rad;
        }
    }
}
