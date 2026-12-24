from launch import LaunchDescription
from launch_ros.actions import Node


def generate_launch_description():
    return LaunchDescription([
        Node(
            package='chassis_controllers',
            executable='dd_differential_chassis_controller',
            name='dd_differential_chassis_controller',
            parameters=[{
                'wheel_radius': 0.15,
                'wheel_track': 0.50,
                'max_rpm': 210.0,
                'cmd_timeout_ms': 300,
                'disable_zero_speed_spin': True,
                'min_linear_speed_for_spin': 1e-3,
                'chassis_cmd_read_topic': '/chassis_command',
                'wheel_motor_write_topic': '/chassis_motor_write',
            }],
            output='screen',
            emulate_tty=True,
        ),
        Node(
            package='hub_controllers',
            executable='dd_differential_nb4_hub_controller',
            name='dd_differential_nb4_hub_controller',
            parameters=[{
                'sbusrc_read_topic': '/sbus_rc',
                'chassis_control_write_topic': '/chassis_command',
                'max_chassis_speed': 1.5,
                'max_chassis_spin_speed': 1.0,
                'rc_mid_value': 992,
                'rc_scale': 819.0,
                'rc_deadband': 30,
                'rc_estop_threshold': 1200,
                'rc_timeout_ms': 300,
                'disable_zero_speed_spin': True,
            }],
            output='screen',
            emulate_tty=True,
        ),
    ])
