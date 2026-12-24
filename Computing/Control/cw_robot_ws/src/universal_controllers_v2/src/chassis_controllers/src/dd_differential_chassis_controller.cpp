#include "chassis_controllers/dd_differential_chassis_controller.hpp"

void DDDifferentialChassisController::publish_stop()
{
    motor_command_.motor1_enable = 0;
    motor_command_.motor1_cmd = 0;
    motor_command_.motor2_enable = 0;
    motor_command_.motor2_cmd = 0;
    motor_command_.motor3_enable = 0;
    motor_command_.motor3_cmd = 0;
    motor_command_.motor4_enable = 0;
    motor_command_.motor4_cmd = 0;

    motor_pub_->publish(motor_command_);
}

void DDDifferentialChassisController::control_loop()
{
    if (!has_received_cmd_ || control_command_.emergency_stop != 0 || wheel_radius_ <= 0.0)
    {
        publish_stop();
        return;
    }

    if (cmd_timeout_ms_ > 0)
    {
        const auto elapsed_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - last_cmd_time_).count();
        if (elapsed_ms > cmd_timeout_ms_)
        {
            if (!was_timed_out_)
            {
                RCLCPP_WARN(this->get_logger(), "Chassis command timeout (%ld ms), disabling motors",
                            static_cast<long>(elapsed_ms));
                was_timed_out_ = true;
            }
            publish_stop();
            return;
        }
        if (was_timed_out_)
        {
            RCLCPP_INFO(this->get_logger(), "Chassis command resumed");
            was_timed_out_ = false;
        }
    }

    if (!std::isfinite(control_command_.x_speed) || !std::isfinite(control_command_.spin_speed))
    {
        publish_stop();
        return;
    }

    const double x_speed = static_cast<double>(control_command_.x_speed);
    double spin_speed = static_cast<double>(control_command_.spin_speed);
    if (disable_zero_speed_spin_ && std::abs(x_speed) < min_linear_speed_for_spin_)
    {
        spin_speed = 0.0;
    }

    const double v_left = x_speed - spin_speed * (wheel_track_ * 0.5);
    const double v_right = x_speed + spin_speed * (wheel_track_ * 0.5);

    // Direct drive (1:1): motor1 is left (+), motor2 is right (-).
    double rpm_left = (v_left * 60.0) / (2.0 * kPi * wheel_radius_);
    double rpm_right = -(v_right * 60.0) / (2.0 * kPi * wheel_radius_);

    const double max_abs_rpm = std::max(std::abs(rpm_left), std::abs(rpm_right));
    if (max_abs_rpm > max_rpm_ && max_abs_rpm > 0.0)
    {
        const double scale = max_rpm_ / max_abs_rpm;
        rpm_left *= scale;
        rpm_right *= scale;
    }

    const auto to_cmd = [](const double rpm) -> int16_t
    {
        return static_cast<int16_t>(
            std::clamp(std::lround(rpm * kRpmToCmdScale), -kProtocolMaxCmd, kProtocolMaxCmd));
    };

    motor_command_.motor1_enable = 1;
    motor_command_.motor1_cmd = to_cmd(rpm_left);

    motor_command_.motor2_enable = 1;
    motor_command_.motor2_cmd = to_cmd(rpm_right);

    motor_command_.motor3_enable = 0;
    motor_command_.motor3_cmd = 0;

    motor_command_.motor4_enable = 0;
    motor_command_.motor4_cmd = 0;

    motor_pub_->publish(motor_command_);
}

int main(const int argc, char** argv)
{
    rclcpp::init(argc, argv);
    const auto node = std::make_shared<DDDifferentialChassisController>();
    rclcpp::spin(node);
    rclcpp::shutdown();
    return 0;
}
