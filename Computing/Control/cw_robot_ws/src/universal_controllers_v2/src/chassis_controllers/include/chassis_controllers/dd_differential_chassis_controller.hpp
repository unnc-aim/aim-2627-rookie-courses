#ifndef BUILD_DD_DIFFERENTIAL_CHASSIS_CONTROLLER_HPP
#define BUILD_DD_DIFFERENTIAL_CHASSIS_CONTROLLER_HPP

#pragma once

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <string>
#include <rclcpp/rclcpp.hpp>

#include "chassis_controllers/msg/chassis_control.hpp"
#include "custom_msgs/msg/write_dd_motor.hpp"

using namespace std::chrono_literals;

class DDDifferentialChassisController : public rclcpp::Node
{
public:
    explicit DDDifferentialChassisController(const rclcpp::NodeOptions& options = rclcpp::NodeOptions())
        : Node("dd_differential_chassis_controller", options)
    {
        this->declare_parameter<double>("wheel_radius", 0.15);
        wheel_radius_ = this->get_parameter("wheel_radius").as_double();
        if (wheel_radius_ <= 0.0)
        {
            RCLCPP_ERROR(this->get_logger(), "Invalid wheel_radius (%.4f), motor output disabled", wheel_radius_);
        }

        this->declare_parameter<double>("wheel_track", 0.50);
        wheel_track_ = this->get_parameter("wheel_track").as_double();

        this->declare_parameter<double>("max_rpm", kProtocolMaxRpm);
        const double requested_max_rpm = this->get_parameter("max_rpm").as_double();
        max_rpm_ = std::clamp(requested_max_rpm, 0.0, kProtocolMaxRpm);
        if (requested_max_rpm != max_rpm_)
        {
            RCLCPP_WARN(this->get_logger(), "Clamped max_rpm from %.2f to %.2f", requested_max_rpm, max_rpm_);
        }

        this->declare_parameter<int64_t>("cmd_timeout_ms", 300);
        cmd_timeout_ms_ = this->get_parameter("cmd_timeout_ms").as_int();

        this->declare_parameter<bool>("disable_zero_speed_spin", true);
        disable_zero_speed_spin_ = this->get_parameter("disable_zero_speed_spin").as_bool();

        this->declare_parameter<double>("min_linear_speed_for_spin", 1e-3);
        min_linear_speed_for_spin_ = std::max(0.0, this->get_parameter("min_linear_speed_for_spin").as_double());

        this->declare_parameter<std::string>("wheel_motor_write_topic", "chassis_motor_write");
        this->declare_parameter<std::string>("chassis_cmd_read_topic", "chassis_command");

        chassis_command_sub_ =
            this->create_subscription<chassis_controllers::msg::ChassisControl>(
                this->get_parameter("chassis_cmd_read_topic").as_string(),
                rclcpp::SensorDataQoS(),
                [this](chassis_controllers::msg::ChassisControl::SharedPtr msg)
                {
                    this->control_command_ = *msg;
                    this->last_cmd_time_ = std::chrono::steady_clock::now();
                    this->has_received_cmd_ = true;
                }
            );

        motor_pub_ =
            this->create_publisher<custom_msgs::msg::WriteDDMotor>(
                this->get_parameter("wheel_motor_write_topic").as_string(),
                rclcpp::SensorDataQoS()
            );

        control_timer_ =
            this->create_wall_timer(
                2ms,
                [this] { control_loop(); });

        RCLCPP_INFO(this->get_logger(), "DD differential chassis controller started");
    }

private:
    static constexpr double kPi = 3.14159265358979323846;
    static constexpr double kProtocolMaxRpm = 210.0;
    static constexpr double kRpmToCmdScale = 100.0;
    static constexpr long kProtocolMaxCmd = 21000L;

    double wheel_radius_{0.15};
    double wheel_track_{0.50};
    double max_rpm_{kProtocolMaxRpm};
    int64_t cmd_timeout_ms_{300};
    bool disable_zero_speed_spin_{true};
    double min_linear_speed_for_spin_{1e-3};

    custom_msgs::msg::WriteDDMotor motor_command_{};
    chassis_controllers::msg::ChassisControl control_command_{};
    std::chrono::steady_clock::time_point last_cmd_time_{};
    bool has_received_cmd_{false};
    bool was_timed_out_{false};

    rclcpp::Subscription<chassis_controllers::msg::ChassisControl>::SharedPtr chassis_command_sub_;
    rclcpp::Publisher<custom_msgs::msg::WriteDDMotor>::SharedPtr motor_pub_;
    rclcpp::TimerBase::SharedPtr control_timer_;

    void publish_stop();
    void control_loop();
};

#endif // BUILD_DD_DIFFERENTIAL_CHASSIS_CONTROLLER_HPP
