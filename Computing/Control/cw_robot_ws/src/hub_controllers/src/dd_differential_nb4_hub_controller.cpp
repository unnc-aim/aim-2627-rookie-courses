#include "hub_controllers/dd_differential_nb4_hub_controller.hpp"

#include <functional>

DDDifferentialNB4HubController::DDDifferentialNB4HubController(const rclcpp::NodeOptions& options)
    : Node("dd_differential_nb4_hub_controller", options)
{
    this->declare_parameter<std::string>("sbusrc_read_topic", "/sbus_rc");
    this->declare_parameter<std::string>("chassis_control_write_topic", "/chassis_command");
    this->declare_parameter<double>("max_chassis_speed", 1.5);
    this->declare_parameter<double>("max_chassis_spin_speed", 1.0);
    this->declare_parameter<int64_t>("rc_mid_value", NB4RCConstants::MID_VALUE);
    this->declare_parameter<double>("rc_scale", NB4RCConstants::SCALE);
    this->declare_parameter<int64_t>("rc_deadband", 30);
    this->declare_parameter<int64_t>("rc_estop_threshold", NB4RCConstants::ESTOP_THRESHOLD);
    this->declare_parameter<int64_t>("rc_timeout_ms", 300);
    this->declare_parameter<bool>("disable_zero_speed_spin", true);

    sbusrc_read_topic_ = this->get_parameter("sbusrc_read_topic").as_string();
    chassis_control_write_topic_ = this->get_parameter("chassis_control_write_topic").as_string();
    max_chassis_speed_ = this->get_parameter("max_chassis_speed").as_double();
    max_chassis_spin_speed_ = this->get_parameter("max_chassis_spin_speed").as_double();
    rc_mid_value_ = static_cast<int16_t>(this->get_parameter("rc_mid_value").as_int());
    rc_scale_ = this->get_parameter("rc_scale").as_double();
    if (rc_scale_ <= 0.0)
    {
        RCLCPP_WARN(this->get_logger(), "Invalid rc_scale (%.2f), fallback to %.2f", rc_scale_, NB4RCConstants::SCALE);
        rc_scale_ = NB4RCConstants::SCALE;
    }
    rc_deadband_ = static_cast<int16_t>(std::max<int64_t>(0, this->get_parameter("rc_deadband").as_int()));
    rc_estop_threshold_ = static_cast<int16_t>(this->get_parameter("rc_estop_threshold").as_int());
    rc_timeout_ms_ = this->get_parameter("rc_timeout_ms").as_int();
    disable_zero_speed_spin_ = this->get_parameter("disable_zero_speed_spin").as_bool();

    rc_sub_ = this->create_subscription<custom_msgs::msg::ReadSBUSRC>(
        sbusrc_read_topic_,
        rclcpp::SensorDataQoS(),
        [this](custom_msgs::msg::ReadSBUSRC::SharedPtr msg)
        {
            this->rc_ = *msg;
            this->last_rc_time_ = std::chrono::steady_clock::now();
            this->rc_received_ = true;
        });

    chassis_command_pub_ = this->create_publisher<chassis_controllers::msg::ChassisControl>(
        chassis_control_write_topic_,
        rclcpp::SensorDataQoS());

    param_subscriber_ = this->add_on_set_parameters_callback(
        std::bind(&DDDifferentialNB4HubController::parametersCallback, this, std::placeholders::_1));

    // 控制周期 2ms (500Hz)
    control_timer_ = this->create_wall_timer(
        2ms,
        [this] { control_loop(); });

    RCLCPP_INFO(this->get_logger(),
                "DD Differential NB4+ Hub Controller started (500Hz). Listening on %s, publishing to %s",
                sbusrc_read_topic_.c_str(), chassis_control_write_topic_.c_str());
}

rcl_interfaces::msg::SetParametersResult DDDifferentialNB4HubController::parametersCallback(
    const std::vector<rclcpp::Parameter>& parameters)
{
    rcl_interfaces::msg::SetParametersResult result;
    result.successful = true;
    result.reason = "success";

    for (const auto& param : parameters)
    {
        if (param.get_name() == "max_chassis_speed" && param.get_type() == rclcpp::ParameterType::PARAMETER_DOUBLE)
        {
            max_chassis_speed_ = param.as_double();
            RCLCPP_INFO(this->get_logger(), "Update max_chassis_speed: %f", max_chassis_speed_);
        }
        else if (param.get_name() == "max_chassis_spin_speed" &&
                 param.get_type() == rclcpp::ParameterType::PARAMETER_DOUBLE)
        {
            max_chassis_spin_speed_ = param.as_double();
            RCLCPP_INFO(this->get_logger(), "Update max_chassis_spin_speed: %f", max_chassis_spin_speed_);
        }
        else if (param.get_name() == "rc_mid_value" && param.get_type() == rclcpp::ParameterType::PARAMETER_INTEGER)
        {
            rc_mid_value_ = static_cast<int16_t>(param.as_int());
            RCLCPP_INFO(this->get_logger(), "Update rc_mid_value: %d", rc_mid_value_);
        }
        else if (param.get_name() == "rc_scale" && param.get_type() == rclcpp::ParameterType::PARAMETER_DOUBLE)
        {
            if (param.as_double() <= 0.0)
            {
                result.successful = false;
                result.reason = "rc_scale must be > 0";
                return result;
            }
            rc_scale_ = param.as_double();
            RCLCPP_INFO(this->get_logger(), "Update rc_scale: %f", rc_scale_);
        }
        else if (param.get_name() == "rc_deadband" && param.get_type() == rclcpp::ParameterType::PARAMETER_INTEGER)
        {
            if (param.as_int() < 0)
            {
                result.successful = false;
                result.reason = "rc_deadband must be >= 0";
                return result;
            }
            rc_deadband_ = static_cast<int16_t>(param.as_int());
            RCLCPP_INFO(this->get_logger(), "Update rc_deadband: %d", rc_deadband_);
        }
        else if (param.get_name() == "rc_estop_threshold" &&
                 param.get_type() == rclcpp::ParameterType::PARAMETER_INTEGER)
        {
            rc_estop_threshold_ = static_cast<int16_t>(param.as_int());
            RCLCPP_INFO(this->get_logger(), "Update rc_estop_threshold: %d", rc_estop_threshold_);
        }
        else if (param.get_name() == "rc_timeout_ms" && param.get_type() == rclcpp::ParameterType::PARAMETER_INTEGER)
        {
            rc_timeout_ms_ = param.as_int();
            RCLCPP_INFO(this->get_logger(), "Update rc_timeout_ms: %ld", static_cast<long>(rc_timeout_ms_));
        }
        else if (param.get_name() == "disable_zero_speed_spin" &&
                 param.get_type() == rclcpp::ParameterType::PARAMETER_BOOL)
        {
            disable_zero_speed_spin_ = param.as_bool();
            RCLCPP_INFO(this->get_logger(), "Update disable_zero_speed_spin: %s",
                        disable_zero_speed_spin_ ? "true" : "false");
        }
    }
    return result;
}

double DDDifferentialNB4HubController::apply_deadband(const int16_t channel_val) const
{
    const double diff = static_cast<double>(channel_val) - static_cast<double>(rc_mid_value_);
    const double abs_diff = std::abs(diff);
    const double deadband = static_cast<double>(rc_deadband_);
    if (abs_diff <= deadband)
    {
        return 0.0;
    }
    const double effective_range = rc_scale_ - deadband;
    if (effective_range <= 0.0)
    {
        return 0.0;
    }
    const double sign = diff > 0.0 ? 1.0 : -1.0;
    const double normalized = sign * (abs_diff - deadband) / effective_range;
    return std::clamp(normalized, -1.0, 1.0);
}

void DDDifferentialNB4HubController::emergency_stop()
{
    chassis_command_.emergency_stop = 1;
    chassis_command_.x_speed = 0.0f;
    chassis_command_.y_speed = 0.0f;
    chassis_command_.spin_speed = 0.0f;
    chassis_command_.power_limit = 0;
    chassis_command_.extra_info.clear();

    chassis_command_pub_->publish(chassis_command_);
}

void DDDifferentialNB4HubController::control_loop()
{
    const size_t estop_idx = static_cast<size_t>(NB4RCConstants::RCChannel::SWITCH_ESTOP);
    const size_t min_channels_required = estop_idx + 1;

    if (!rc_received_)
    {
        emergency_stop();
        return;
    }

    if (rc_timeout_ms_ > 0)
    {
        const auto elapsed_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - last_rc_time_).count();
        if (elapsed_ms > rc_timeout_ms_)
        {
            if (!was_timed_out_)
            {
                RCLCPP_WARN(this->get_logger(), "SBUS RC timeout (%ld ms), triggering emergency stop",
                            static_cast<long>(elapsed_ms));
                was_timed_out_ = true;
            }
            emergency_stop();
            return;
        }
        if (was_timed_out_)
        {
            RCLCPP_INFO(this->get_logger(), "SBUS RC signal resumed");
            was_timed_out_ = false;
        }
    }

    if (!rc_.online
        || rc_.frame_lost
        || rc_.fail_safe
        || rc_.channels.size() < min_channels_required
        || static_cast<int16_t>(rc_.channels[estop_idx]) > rc_estop_threshold_)
    {
        emergency_stop();
        return;
    }

    const double norm_st = apply_deadband(
        static_cast<int16_t>(rc_.channels[static_cast<size_t>(NB4RCConstants::RCChannel::STEERING)]));
    const double norm_th = apply_deadband(
        static_cast<int16_t>(rc_.channels[static_cast<size_t>(NB4RCConstants::RCChannel::THROTTLE)]));

    chassis_command_.emergency_stop = 0;
    chassis_command_.power_limit = 0;
    chassis_command_.extra_info.clear();
    chassis_command_.x_speed = static_cast<float>(norm_th * max_chassis_speed_);
    chassis_command_.y_speed = 0.0f;

    // 前双轮差速 + 后两被动万向轮构型：线速度为 0 时默认禁止转向
    if (disable_zero_speed_spin_ && norm_th == 0.0)
    {
        chassis_command_.spin_speed = 0.0f;
    }
    else
    {
        chassis_command_.spin_speed = static_cast<float>(-norm_st * max_chassis_spin_speed_);
    }

    chassis_command_pub_->publish(chassis_command_);
}

int main(const int argc, char** argv)
{
    rclcpp::init(argc, argv);
    const auto node = std::make_shared<DDDifferentialNB4HubController>();

    rclcpp::on_shutdown([&]
    {
        node->emergency_stop();
        RCLCPP_INFO(node->get_logger(), "Differential NB4+ hub controller shutting down safely...");
    });

    rclcpp::spin(node);
    rclcpp::shutdown();
    return 0;
}
