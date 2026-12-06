# 从 Python 上手 C++

面向已经会 Python、刚开始学习 C++ 的同学。课程固定为两节，使用 C++17。

| 课程 | 题目范围 | 讲义 Markdown | 讲义 PDF | 可编辑 PPT |
| --- | --- | --- | --- | --- |
| [第一课：从 Python 上手 C++ 基础](Lesson-1/README.md) | S01–S80 | [阅读讲义](Lesson-1/Lecture.md) | [70 页](Lesson-1/Lecture.pdf) | [74 页](Lesson-1/Slides.pptx) |
| [第二课：C++ 面向对象入门](Lesson-2/README.md) | 教程配套练习 | [第一篇：类与对象入门](Lesson-2/01_basics/tutorial1.md) · [第二篇：四大特性、析构函数与内存模型](Lesson-2/02_four_pillars/tutorial2.md) | — | — |

## 环境配置与独立题库

- **环境配置**：[ENV_SETUP.md](ENV_SETUP.md)
- **VSCode**：[中文指南](Setup/VSCode本地环境配置_zh.md) · [中文 PDF](Setup/VSCode本地环境配置_zh.pdf)
- **CLion**：[中文指南](Setup/CLion本地环境配置_zh.md) · [中文 PDF](Setup/CLion本地环境配置_zh.pdf)
- **120 道独立题目**：[完整题库](Exercises/README.md) · [仅题面](Exercises/Statements/README.md)
- **参考程序**：[第一课 S01–S80](Lesson-1/Examples/README.md) · [第二课示例与练习参考实现](Lesson-2/README.md)

## 学习顺序

第一课从编译与解释、最小程序和流开始，包含 CMake 本地构建，再学习类型、条件、循环、容器、文本解析、函数、内存、引用、指针和结构体。

第二课承接第一课，用同一套宠物管理案例逐步演进：第一篇从面向过程过渡到类、对象与头文件拆分，第二篇展开封装、继承、多态、抽象，以及析构函数与对象内存模型。每篇末尾配有动手练习。

第一课讲义包含介绍性正文以及 S01–S80 的完整题面、输入输出、约束、样例和初始代码，PPT 介绍概念，练习处只标题号。O01–O40 为面向对象的独立练习，题面和题解收录在独立题库。

## 使用材料

1. 按 [课前环境配置](ENV_SETUP.md) 准备本地编译环境。
2. 按讲义或教程的学习顺序阅读并完成练习。课堂入口由教师提供，CPP-Classroom 中每题保留一份完整 `.cpp`。
3. 第一课的 [CMake 演示](Lesson-1/CMakeIntro/README.md) 用已有 S01 说明本地配置、构建和运行。
4. 需要按题号查找材料时，查看 [独立题库](Exercises/README.md) 或 [120 题索引](Exercises.md)。

投影片也提供内容 Markdown：[第一课](Lesson-1/Slides.md)。

[返回计算方向](../README.md)
