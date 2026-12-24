# ROS 2 与 C++ 机制——从行为树到机器人决策

以 PolarBear 哨兵项目为例，讲解 ROS 2 消息怎样进入行为树、Blackboard、C++ 条件节点与 XML 行为树怎样配合，让机器人依据赛场状态切换行为。建议先完成 [Nav2 全景导论](../05-Nav2/README.md)，其中 0.7 节介绍了行为树在 Nav2 中的作用。

## 课程材料

- [学员版课件 Markdown](Slides/slides.md)：只包含幻灯片内容。
- [讲师版课件 Markdown](Presenter/slides.md)：内容相同，另附逐页讲述者备注和点击提示。
- [网页版课件](Web/)：可直接放映的静态课件，含 BT Lens 行为树单步演示。

## 在本地运行网页版

学员无需安装 Slidev。在课程仓库根目录运行以下命令。

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory Computing/Navigation/07-BehaviorTree/Web
```

用浏览器打开 [http://127.0.0.1:8080/](http://127.0.0.1:8080/)。放映结束后，在终端按 `Ctrl+C` 停止服务。

[上一门课：Nav2 全景导论](../05-Nav2/README.md) · [返回导航组学习路线](../README.md) · [返回 Computing 方向](../../README.md)
