#ifndef HUB_CONTROLLERS_DD_DIFFERENTIAL_NB4_HUB_CONTROLLER_HPP
#define HUB_CONTROLLERS_DD_DIFFERENTIAL_NB4_HUB_CONTROLLER_HPP

#pragma once

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include <rclcpp/rclcpp.hpp>

#include "chassis_controllers/msg/chassis_control.hpp"
#include "custom_msgs/msg/read_sbusrc.hpp"

using namespace std::chrono_literals;

struct NB4RCConstants
{
    enum class RCChannel : size_t
    {
        STEERING = 0,     // CH1: 方向手轮 (Steering Wheel) -> 转向角速度 (spin_speed)
        THROTTLE = 1,     // CH2: 油门扳机 (Throttle Trigger) -> 前后线速度 (x_speed)
        SWITCH_ESTOP = 4, // CH5: SW1 开关/按键 -> 急停开关 (E-STOP)
    };

    static constexpr int16_t MID_VALUE = 992;
    static constexpr double SCALE = 819.0;
    static constexpr int16_t ESTOP_THRESHOLD = 1200;
};

class DDDifferentialNB4HubController : public rclcpp::Node
{
public:
    explicit DDDifferentialNB4HubController(const rclcpp::NodeOptions& options = rclcpp::NodeOptions());

    void emergency_stop();

private:
    std::string sbusrc_read_topic_{"/sbus_rc"};
    std::string chassis_control_write_topic_{"/chassis_command"};

    double max_chassis_speed_{1.5};
    double max_chassis_spin_speed_{1.0};
    int16_t rc_mid_value_{NB4RCConstants::MID_VALUE};
    double rc_scale_{NB4RCConstants::SCALE};
    int16_t rc_deadband_{30};
    int16_t rc_estop_threshold_{NB4RCConstants::ESTOP_THRESHOLD};
    int64_t rc_timeout_ms_{300};
    bool disable_zero_speed_spin_{true};

    custom_msgs::msg::ReadSBUSRC rc_{};
    chassis_controllers::msg::ChassisControl chassis_command_{};
    std::chrono::steady_clock::time_point last_rc_time_{};
    bool rc_received_{false};
    bool was_timed_out_{false};

    rclcpp::Subscription<custom_msgs::msg::ReadSBUSRC>::SharedPtr rc_sub_;
    rclcpp::Publisher<chassis_controllers::msg::ChassisControl>::SharedPtr chassis_command_pub_;
    rclcpp::TimerBase::SharedPtr control_timer_;

    rclcpp::node_interfaces::OnSetParametersCallbackHandle::SharedPtr param_subscriber_;
    rcl_interfaces::msg::SetParametersResult parametersCallback(const std::vector<rclcpp::Parameter>& parameters);

    void control_loop();
    [[nodiscard]] double apply_deadband(int16_t channel_val) const;
};

#endif // HUB_CONTROLLERS_DD_DIFFERENTIAL_NB4_HUB_CONTROLLER_HPP
