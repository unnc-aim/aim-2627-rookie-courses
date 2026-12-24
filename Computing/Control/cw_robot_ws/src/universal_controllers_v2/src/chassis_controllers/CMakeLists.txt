cmake_minimum_required(VERSION 3.8)
project(chassis_controllers)

if (CMAKE_COMPILER_IS_GNUCXX OR CMAKE_CXX_COMPILER_ID MATCHES "Clang")
    add_compile_options(-Wall -Wextra -Wpedantic)
endif ()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# find dependencies
find_package(ament_cmake REQUIRED)

find_package(rosidl_default_generators REQUIRED)
find_package(geometry_msgs REQUIRED)
find_package(sensor_msgs REQUIRED)
find_package(std_msgs REQUIRED)
find_package(rclcpp REQUIRED)
find_package(custom_msgs REQUIRED)
find_package(Eigen3 REQUIRED)
find_package(universal_utils REQUIRED)

rosidl_generate_interfaces(${PROJECT_NAME}
        "msg/ChassisControl.msg"

        DEPENDENCIES
        std_msgs
        geometry_msgs
        sensor_msgs
)
ament_export_dependencies(rosidl_default_runtime)

add_executable(dd_differential_chassis_controller src/dd_differential_chassis_controller.cpp)
ament_target_dependencies(dd_differential_chassis_controller rclcpp std_msgs custom_msgs universal_utils)
rosidl_get_typesupport_target(
        cpp_typesupport_target
        ${PROJECT_NAME}
        "rosidl_typesupport_cpp"
)
target_link_libraries(
        dd_differential_chassis_controller
        ${cpp_typesupport_target}
        Eigen3::Eigen
)


target_include_directories(dd_differential_chassis_controller PUBLIC
        $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
        $<INSTALL_INTERFACE:include>
        ${EIGEN3_INCLUDE_DIRS}
)
target_compile_features(dd_differential_chassis_controller PUBLIC c_std_99 cxx_std_17)  # Require C99 and C++17

install(TARGETS dd_differential_chassis_controller
        DESTINATION lib/${PROJECT_NAME})

if (BUILD_TESTING)
    find_package(ament_lint_auto REQUIRED)
    # the following line skips the linter which checks for copyrights
    # comment the line when a copyright and license is added to all source files
    set(ament_cmake_copyright_FOUND TRUE)
    # the following line skips cpplint (only works in a git repo)
    # comment the line when this package is in a git repo and when
    # a copyright and license is added to all source files
    set(ament_cmake_cpplint_FOUND TRUE)
    ament_lint_auto_find_test_dependencies()
endif ()

ament_package()
