//
// Created by hang on 4/17/26.
//

#ifndef BUILD_UNIT_UTILS_H
#define BUILD_UNIT_UTILS_H

#include "cmath"

#pragma once

namespace aim::algorithm
{
    int mps_to_rpm(double mps, double wheel_radius, double reduction_ratio);

    int dps_to_rpm(double dps);

    float calculate_difference_in_rad(float current_angle, float target_angle);

    float normalize_angle(float original_rad);
}

#endif //BUILD_UNIT_UTILS_H
