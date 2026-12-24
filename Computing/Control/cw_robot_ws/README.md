# cw_robot_ws

## 一、仓库概述与架构

本仓库是一个基于 ROS 2 的机器人底盘控制工作空间（当前已完整实现双轮直驱差速小车方案），涵盖了从**遥控器 S.BUS 信号采集与逻辑处理、底盘运动学解算，到底层电机 Topic 收发与 EtherCAT 硬件驱动**的完整控制链路。

### 仓库架构

控制数据流遵循 **`硬件通讯层 -> 遥控中枢层 -> 底盘解算层 -> 硬件通讯层`** 的分层解耦架构：

```text
[遥控器 / 电机] <--EtherCAT--> [EcatV2_Master]
                                  │        ▲
                        /sbus_rc  │        │ 电机控制 Topic
                                  ▼        │
                        [hub_controllers]  │
                                  │        │
                /chassis_command  │        │
                                  ▼        │
                     [universal_controllers_v2]
                      (chassis_controllers)
```

各核心目录职责如下：

- **`src/EcatV2_Master`**（含 `soem`、`soem_wrapper`、`custom_msgs`）：EtherCAT 主站及硬件抽象层，负责与下位机高速周期通讯，向上发布 S.BUS 遥控数据（`/sbus_rc`，`custom_msgs/msg/ReadSBUSRC`）与电机反馈，并接收电机控制 Topic 下发至总线。
- **`src/soem_bringup`**：EtherCAT 从站配置文件包（如 `config/config-diff-dd.yaml`），定义从站任务类型、CAN ID、控制模式及各 ROS 2 Topic 映射关系。
- **`src/hub_controllers`**：遥控逻辑与指令中枢层（现有 `dd_differential_nb4_hub_controller`），订阅 `/sbus_rc`，完成通道映射、死区滤波、急停与断联超时保护，并向下游发布统一的底盘速度控制指令 `/chassis_command`（`chassis_controllers/msg/ChassisControl`）。
- **`src/universal_controllers_v2`**（含 `chassis_controllers`、`universal_utils`）：底盘控制器与通用算法库（现有 `dd_differential_chassis_controller` 以及 PID、单位换算等工具），订阅 `/chassis_command`，完成底盘逆运动学解算与安全限幅，最终发布电机控制 Topic。

---

## 二、待完成开发任务

你需要在当前工作空间基础上，扩展实现一套**长方形四舵轮全向底盘**的遥控与控制功能，主要包括以下两部分工作：

### 1. 在 `universal_controllers_v2` 下新增四舵轮底盘控制器（Chassis 类型）

在 `src/universal_controllers_v2/src/chassis_controllers` 中创建一个新的底盘控制器节点及对应头文件，并在 `CMakeLists.txt` 中注册编译：

- **长方形四舵轮运动学解算**：
   - 针对四个舵轮呈长方形分布的底盘构型（需独立配置前后轴距与左右轮距），根据目标 `(x_speed, y_speed, spin_speed)` 解算出四个轮组的舵向目标角度与轮速，并处理舵向就近转角（劣弧优化）与轮速同步限幅。
- **Topic 收发与控制闭环**：
   - 订阅 `/chassis_command`（`chassis_controllers/msg/ChassisControl`）获取期望运动状态与 `emergency_stop` 标志。
   - 订阅舵向与轮毂电机反馈 Topic 以获取当前舵角/编码器及轮速状态，计算控制量后发布对应的舵向控制 Topic 与轮毂驱动控制 Topic；在超时或急停状态下统一下发安全停机指令（`enable = 0`）。
- **核心运动能力**：
   - 支持基础**平地全向/平面运动**（前后、左右平移、复合转向）。
   - 支持**原地小陀螺自转**功能（可在原地以设定角速度持续自转）。

### 2. 在 `hub_controllers` 下新增 5 通道遥控控制类型

在 `src/hub_controllers` 中参考现有 `dd_differential_nb4_hub_controller` 创建一个新的遥控节点及对应 launch 文件，完成 **5 个遥控通道**的解析并发布 `chassis_controllers/msg/ChassisControl`（如 `/chassis_command`）：

- **CH1 ~ CH4（前四个通道）**：负责控制底盘的基础平地运动，将摇杆通道值经死区处理与归一化后映射为 `x_speed`、`y_speed` 及基础旋转/转向控制量 `spin_speed`（通道具体对应关系与极性按实际遥控器手感配置为参数或常量）。
- **CH5（第五通道）**：作为三段式模式切换开关，负责切换底盘的三种工作状态：
   1. **急停模式**：置 `emergency_stop = 1` 并清空所有速度指令。
   2. **正常运动模式**：置 `emergency_stop = 0`，由前四个通道控制底盘正常平地运动。
   3. **原地小陀螺自转模式**：置 `emergency_stop = 0`，以固定或可调参数设定的自转角速度输出原地自转指令（小陀螺模式）。
- **安全保护**：需同时保留 S.BUS 离线（`online == 0`）、丢帧/失控保护（`frame_lost` / `fail_safe`）、信号接收超时及节点退出时的自动急停保护。
