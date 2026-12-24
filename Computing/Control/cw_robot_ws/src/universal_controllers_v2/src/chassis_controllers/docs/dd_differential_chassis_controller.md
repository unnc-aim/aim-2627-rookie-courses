# DD M1502E_111 Differential Chassis Controller

This node is for a two-wheel differential drive chassis using 2 direct-drive **M1502E_111** DD motors (`motor1` = left wheel `+`, `motor2` = right wheel `-`) with passive caster wheels.

This controller **does not** have a power limit controller.

Could be controlled by receiving `chassis_controllers/msg/ChassisControl` message.

When using this controller, please set both drive motors to **speed control mode** (`0.01 rpm/LSB`, range `-21000 ~ 21000` for `-210 ~ 210 rpm`) in the ecat config.

## ROS2 Parameters

|        Parameter         |  type   |         default         |                     description                     |
|:------------------------:|:-------:|:-----------------------:|:---------------------------------------------------:|
|      `wheel_radius`      | double  |          0.15           |           Wheel **radius** (unit: meter)            |
|      `wheel_track`       | double  |          0.50           | Distance between left and right wheels (unit: meter) |
|        `max_rpm`         | double  |          210.0          |   Software max wheel speed (clamped to 210.0 rpm)   |
|     `cmd_timeout_ms`     | int64_t |           300           | Command timeout in ms (0 or negative disables check) |
| `disable_zero_speed_spin`|  bool   |         `true`          |  Disable spin when `|x_speed| < min_linear_speed_for_spin` |
| `min_linear_speed_for_spin` | double |        `1e-3`        | Linear speed threshold (m/s) below which spin is disabled |
| `wheel_motor_write_topic`| string  |  `chassis_motor_write`  |            command topic of drive motor             |
| `chassis_cmd_read_topic` | string  |    `chassis_command`    |         command topic of the whole chassis          |

## Control Message Def

```bash
float32 x_speed       # unit: m/s (forward positive)
float32 y_speed       # unused
float32 spin_speed    # unit: rad/s (CCW / turn left positive)
uint8 emergency_stop  # 0/1 (when 1, disables motors with enable=0, cmd=0)

uint8 power_limit     # unused
uint8[] extra_info    # unused
```
