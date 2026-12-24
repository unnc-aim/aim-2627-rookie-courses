# FlySky Noble NB4+ 差速底盘遥控节点使用说明

本包提供 `dd_differential_nb4_hub_controller` 节点，用于将 **FlySky Noble NB4+** S.BUS 遥控信号映射为 `chassis_controllers/msg/ChassisControl` 指令，控制**前双轮直驱差速 + 后双被动万向轮**底盘。

## 一、 操控映射定义

| 遥控器物理控件 | 通道 | 物理动作 | 对应底盘指令 | 极性说明 |
| :--- | :---: | :--- | :--- | :--- |
| **油门扳机 (Throttle Trigger)** | **CH2** | 往后扣 / 往前推 | **前后线速度 `x_speed`** | 扣手前进 (+)，推手倒车 (-) |
| **方向手轮 (Steering Wheel)** | **CH1** | 逆时针左打 / 顺时针右打 | **转向角速度 `spin_speed`** | 左打左转 (+)，右打右转 (-) |
| **SW1 按键开关** | **CH5** | 按下激活 / 弹起复位 | **急停开关 `emergency_stop`** | `> 1200` 时立即触发急停 |

- 控制周期：**500 Hz（2ms）**。
- 零速禁转保护（默认开启 `disable_zero_speed_spin = true`）：当油门在死区内（`x_speed == 0`）时，自动将 `spin_speed` 置 `0`，避免前双差速轮 + 后双被动万向轮构型在零速下原地扭转。
- 安全保护：未收到信号、S.BUS 超时（默认 `300 ms`）、`online == 0`、`frame_lost != 0`、`fail_safe != 0`、`CH5 > 1200` 或节点退出时，均自动发布 `emergency_stop = 1` 与零速指令。

## 二、 ROS 2 参数

| 参数 | 类型 | 默认值 | 说明 |
| :--- | :---: | :---: | :--- |
| `sbusrc_read_topic` | string | `/sbus_rc` | 订阅 S.BUS 遥控话题 |
| `chassis_control_write_topic` | string | `/chassis_command` | 发布底盘控制指令话题 |
| `max_chassis_speed` | double | `1.5` | 最大线速度（m/s，对应 30cm 轮径 M1502E_111 额定 95 rpm 约 1.49 m/s） |
| `max_chassis_spin_speed` | double | `1.0` | 最大转向角速度（rad/s） |
| `rc_mid_value` | int64 | `992` | 通道中位值 |
| `rc_scale` | double | `819.0` | 通道半行程缩放系数 |
| `rc_deadband` | int64 | `30` | 摇杆/手轮死区 |
| `rc_estop_threshold` | int64 | `1200` | CH5 急停触发阈值 |
| `rc_timeout_ms` | int64 | `300` | S.BUS 超时时间（ms，`<= 0` 关闭） |
| `disable_zero_speed_spin` | bool | `true` | 零线速度时是否禁止转向 |

## 三、 编译与运行

```bash
cd /home/aerialstewart/Differential_drive_robot_ws
colcon build --packages-select chassis_controllers hub_controllers
source install/setup.bash

# 一键启动差速底盘控制器与 NB4+ Hub 控制器
ros2 launch hub_controllers dd_differential_nb4.launch.py

# 或分终端单独启动：
# 终端 1：启动差速底盘控制器
ros2 run chassis_controllers dd_differential_chassis_controller

# 终端 2：启动 NB4+ Hub 控制器
ros2 run hub_controllers dd_differential_nb4_hub_controller
```
