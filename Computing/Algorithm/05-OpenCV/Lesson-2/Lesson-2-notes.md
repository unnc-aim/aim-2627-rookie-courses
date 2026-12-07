# OpenCV Lesson 2：从像素到平面位姿

## 1. 图像、像素与坐标

### 1.1 图像在 NumPy 中是什么

灰度图通常是二维数组，形状为 `(height, width)`；彩色图通常是三维数组，形状为 `(height, width, channels)`。

- 像素坐标写成 `(x, y)`，其中 `x` 是列，`y` 是行。
- 访问像素时写成 `image[y, x]`。
- 图像尺寸通常写成“宽 × 高”，数组形状则写成“高 × 宽 × 通道数”。

```python
height, width = image.shape[:2]
pixel = image[y, x]
```

### 1.2 BGR 顺序

OpenCV 默认使用 BGR，而不是常见的 RGB：

```python
blue, green, red = cv2.split(image)
```

处理颜色时要确认通道顺序；把 BGR 图像直接按 RGB 显示，颜色会看起来不对。

## 2. 颜色通道与颜色掩码

对于蓝色目标，可以观察 $B-R$；对于红色目标，可以观察 $R-B$：

```python
blue_channel, _, red_channel = cv2.split(image.astype(np.int16))
colour_difference = blue_channel - red_channel
colour_mask = (colour_difference > threshold).astype(np.uint8) * 255
```

对图像特别是像素进行处理时，一般会先把色彩空间归一化到 `[0,1]` 的浮点区间

颜色掩码只是在像素层面筛选颜色相对突出的区域，仍可能受到过曝、环境光、反光、光晕、自动曝光和白平衡影响。实际流程常把颜色条件和亮度条件相交：

```python
gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
_, bright_mask = cv2.threshold(gray, 125, 255, cv2.THRESH_BINARY)
final_mask = cv2.bitwise_and(colour_mask, bright_mask)
```

## 3. 亮度、对比度与二值化

### 3.1 线性亮度变换

$$x'=ax+b.$$

$a$ 控制对比度，$b$ 控制整体亮度。结果要裁剪到 $[0,255]$，再转换回 `uint8`：

```python
def adjust_brightness(image, a, b):
    return np.clip(
        a * image.astype(np.float32) + b, 0, 255
    ).astype(np.uint8)
```

### 3.2 固定阈值二值化

给定灰度阈值 $T$：

$$
M(x,y)=
\begin{cases}
255,&I(x,y)>T\\
0,&I(x,y)\le T.
\end{cases}
$$

```python
gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
_, mask = cv2.threshold(gray, threshold, 255, cv2.THRESH_BINARY)
```

二值图简单、速度快，适合后续轮廓分析；但它把每个像素独立分成黑或白，对阈值非常敏感。

### 3.3 二值化为什么不稳定

固定阈值依赖像素的**绝对亮度**。光照、曝光、反光或噪声变化后，像素可能跨过阈值，导致目标区域变大、变小、断裂或粘连。同一物体在画面不同位置甚至可能需要不同阈值。

所以二值掩码应理解为候选区域，而不是物体真实边界。应检查目标是否断裂、背景是否大量进入，并结合颜色、面积、形状和位置继续筛选。

## 4. Sobel：从亮度区域转向亮度变化

二值化直接问“这个像素够不够亮”；Sobel 则观察“附近的灰度变化有多快”。边缘附近的梯度幅值较大，因此 Sobel 更关注轮廓位置，而不是固定的绝对亮度。

```python
gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
blurred = cv2.GaussianBlur(gray, (5, 5), 0)
gx = cv2.Sobel(blurred, cv2.CV_32F, 1, 0, ksize=3)
gy = cv2.Sobel(blurred, cv2.CV_32F, 0, 1, ksize=3)
gradient = cv2.magnitude(gx, gy)
gradient_u8 = cv2.normalize(
    gradient, None, 0, 255, cv2.NORM_MINMAX
).astype(np.uint8)
_, edge_mask = cv2.threshold(gradient_u8, 55, 255, cv2.THRESH_BINARY)
```

梯度幅值近似为：

$$|G|=\sqrt{G_x^2+G_y^2}.$$

Sobel 对整体亮度平移不那么敏感，能突出灯条边缘和矩形边界；但噪声、纹理和反光同样会产生梯度，而且梯度图通常包含目标两侧边缘，不一定直接形成完整区域。它不能替代二值化，只是关注点不同：二值化偏向区域提取，Sobel 偏向边界提取。

## 5. 轮廓与灯条筛选

```python
contours, _ = cv2.findContours(
    mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
)
```

`findContours` 的输入通常是单通道二值图。每个轮廓是一组边界点，可以计算面积和外接形状。

灯条不一定水平或竖直，因此使用旋转矩形：

```python
rect = cv2.minAreaRect(contour)
center, (width, height), angle = rect
box = np.int32(cv2.boxPoints(rect))
```

常见筛选条件：

- 面积不能太小，排除噪点；
- 长边与短边比例足够大，保留细长目标；
- 短边不能太窄，排除孤立亮点；
- 两个候选灯条的长轴方向应接近；
- 两条灯条的距离、中心高度差和左右顺序要合理。

筛选条件应对应目标的几何先验。阈值过严会漏检，过松会把反光和背景送入后续步骤。

## 6. PnP 的问题定义

PnP（Perspective-n-Point）要解决的是：已知物体坐标系中的若干三维点、它们在图像中的像素位置，以及相机内参，求物体相对相机的姿态。

姿态由旋转 $R$ 和平移 $t$ 共同表示。物体点、像素点和相机模型三者必须建立正确的对应关系。

## 7. 三个坐标系

### 7.1 物体坐标系

本课把装甲板中心作为物体坐标原点，角点坐标用米表示：

```python
half_width = marker_width_m / 2
half_height = marker_height_m / 2
object_points = np.array([
    [-half_width, -half_height, 0.0],  # 左上
    [ half_width, -half_height, 0.0],  # 右上
    [ half_width,  half_height, 0.0],  # 右下
    [-half_width,  half_height, 0.0],  # 左下
])
```

四个物体点的顺序必须与四个像素点严格对应。顺序错了，求解可能仍然成功，但姿态会错误。

### 7.2 相机坐标系

本课采用 $X_c$ 向右、$Y_c$ 向下、$Z_c$ 指向相机前方。物体点到相机坐标的变换为：

$$P_c=RP_o+t.$$

$t$ 是物体坐标原点在相机坐标系中的位置，不是相机在物体坐标系中的位置。$t_z$ 是原点的相机深度，而 $\lVert t\rVert$ 是相机光心到原点的直线距离，两者不要混淆。

## 8. 刚体变换：平移、旋转与约束

### 8.1 为什么需要平移和旋转

仅知道一个物体点在两个坐标系中的坐标，还不能描述整个物体的空间关系。我们需要一个变换，把物体坐标系中的任意点都转换到相机坐标系：

$$P_c=RP_o+t.$$

这里有两类量：

- **平移 $t$**：描述两个坐标系原点之间的位置差。它有三个分量 $(t_x,t_y,t_z)$，分别表示沿相机 $X_c,Y_c,Z_c$ 方向的位移。
- **旋转 $R$**：描述物体坐标轴相对于相机坐标轴的朝向变化。它决定物体的左右、上下和法向分别指向哪里。

平移和旋转合起来称为刚体变换。刚体变换只改变物体的位置和朝向，不改变物体内部任意两点之间的距离、角度和形状。因此，三维刚体位姿共有 **6 个自由度**：3 个平移自由度加 3 个旋转自由度。

### 8.2 旋转矩阵不是任意的 3×3 矩阵

虽然 $R$ 写成 $3\times3$ 矩阵，但它不能有 9 个任意元素。真正的旋转矩阵必须满足：

$$R^{\mathsf T}R=I,\qquad \det(R)=+1.$$

第一条约束表示 $R$ 的列向量两两正交且长度为 1，不会拉伸或剪切坐标轴；第二条约束表示这是保持方向的真正旋转，而不是带镜像翻转的反射变换。

因此旋转矩阵虽然有 9 个数，但只有 3 个独立自由度。旋转通常还可以用三种方式表示：

- **旋转矩阵**：适合做坐标变换和组合。
- **旋转向量**：方向是旋转轴，长度是旋转角；OpenCV 的 `rvec` 使用这种表示。
- **欧拉角**：直观，但旋转顺序会影响结果，并可能遇到万向节锁，不适合作为唯一的内部表示。

`cv2.Rodrigues(rvec)` 可以在旋转向量和旋转矩阵之间转换。不要把 `rvec` 的三个分量直接当成绕 $X,Y,Z$ 轴的三个独立角度。

### 8.3 齐次变换矩阵

把旋转和平移合并，可以写成 $4\times4$ 齐次变换矩阵：

$$
T_{c\leftarrow o}=
\begin{bmatrix}
R&t\\
0\ 0\ 0&1
\end{bmatrix},\qquad
\begin{bmatrix}P_c\\1\end{bmatrix}
=T_{c\leftarrow o}\begin{bmatrix}P_o\\1\end{bmatrix}.
$$

下标 $c\leftarrow o$ 表示“把物体坐标表示转换成相机坐标表示”。矩阵乘法的顺序很重要：如果先经过物体到世界的变换，再经过世界到相机的变换，则

$$T_{c\leftarrow o}=T_{c\leftarrow w}T_{w\leftarrow o}.$$

不能把平移向量和旋转矩阵随意相加；刚体变换的组合应使用齐次矩阵乘法。

### 8.4 逆变换

PnP 得到的是物体到相机的变换：

$$P_c=RP_o+t.$$

如果要把相机坐标转换回物体坐标，需要逆变换：

$$P_o=R^{\mathsf T}(P_c-t).$$

对应的齐次矩阵为：

$$
T_{o\leftarrow c}=T_{c\leftarrow o}^{-1}
=
\begin{bmatrix}
R^{\mathsf T}&-R^{\mathsf T}t\\
0\ 0\ 0&1
\end{bmatrix}.
$$

注意逆变换的平移不是简单地写成 $-t$；它还要经过 $R^{\mathsf T}$ 旋转。

### 8.5 PnP 中的额外约束

PnP 不只是寻找任意的 $R,t$，还必须满足物理和建模约束：

1. **旋转约束**：$R^{\mathsf T}R=I$ 且 $\det(R)=+1$。
2. **刚体约束**：物体点之间的距离应由输入模型固定，不能通过求解同时改变物体尺寸。
3. **正深度约束**：可见物体点通常应满足 $Z_c>0$，否则点在相机后方，通常不是有效姿态。
4. **平面约束**：本课的装甲板模型满足 $Z_o=0$，四个点必须共面；这也是平面 PnP 可能出现姿态歧义的原因。
5. **单位约束**：`object_points` 若以米为单位，`tvec` 也以米为单位；尺寸缩放会按相同比例缩放平移结果。
6. **对应约束**：第 $i$ 个物体点必须对应第 $i$ 个像素点。对应关系错误时，算法可能找到一个数学上可行、但物理上错误的解。

这些约束解释了为什么不能把 PnP 看成普通的线性拟合：未知量必须位于合法的三维旋转和平移空间中，并且投影结果要同时符合图像观测和物体几何。

## 9. 针孔相机模型与内参

忽略镜头畸变时：

$$u=f_x\frac{X_c}{Z_c}+c_x,\qquad v=f_y\frac{Y_c}{Z_c}+c_y.$$

$f_x,f_y$ 是像素焦距，$(c_x,c_y)$ 是主点，$Z_c$ 是深度，$(u,v)$ 是像素坐标。齐次形式为：

$$
s\begin{bmatrix}u\\v\\1\end{bmatrix}
=K\begin{bmatrix}X_c\\Y_c\\Z_c\end{bmatrix},
\qquad
K=\begin{bmatrix}f_x&0&c_x\\0&f_y&c_y\\0&0&1\end{bmatrix}.
$$

$K$ 是相机内参矩阵。若内参只是估计值，PnP 仍可能返回数值结果，但距离、姿态和法向量不一定有真实物理意义；实际项目应使用相机标定得到内参和畸变参数。

## 10. 单应性矩阵

单应性矩阵描述两个平面之间的投影变换。将平面点和像素点写成二维齐次坐标：

$$q=\begin{bmatrix}X\\Y\\1\end{bmatrix},\qquad p=\begin{bmatrix}u\\v\\1\end{bmatrix},\qquad p\sim Hq.$$

$H$ 是非奇异的 $3\times3$ 矩阵；$\sim$ 表示两边只差一个非零比例因子。因此 $H$ 乘以任意非零常数仍表示同一个变换，$H$ 只有 8 个自由度。

当物体点都在 $Z_o=0$ 平面上时：

$$
p\sim K\begin{bmatrix}r_1&r_2&t\end{bmatrix}
\begin{bmatrix}X_o\\Y_o\\1\end{bmatrix}
=H\begin{bmatrix}X_o\\Y_o\\1\end{bmatrix}.
$$

所以 $H=K[r_1\;r_2\;t]$，其中 $r_1,r_2$ 是旋转矩阵 $R$ 的前两列。单独的 $H$ 不直接给出完整三维旋转；知道 $K$ 后，才可以进一步分解出姿态信息。

## 11. PnP 的优化目标与代码

PnP 已知物体点 $P_{o,i}$、像素点 $p_i$ 和相机内参 $K$，寻找使投影尽量吻合的 $R,t$：

$$
\min_{R,t}\sum_i
\left\|p_i-\operatorname{project}(K,R,t,P_{o,i})\right\|^2.
$$

这就是重投影误差的平方和。典型代码：

```python
ok, rvec, tvec = cv2.solvePnP(
    object_points, image_points,
    camera_matrix, dist_coeffs,
    flags=cv2.SOLVEPNP_IPPE,
)
rotation, _ = cv2.Rodrigues(rvec)
reprojected, _ = cv2.projectPoints(
    object_points, rvec, tvec,
    camera_matrix, dist_coeffs,
)
reprojected = reprojected.reshape(-1, 2)
pixel_errors = np.linalg.norm(reprojected - image_points, axis=1)
rmse = np.sqrt(np.mean(pixel_errors ** 2))
```

`rvec` 是旋转向量，不是旋转矩阵；`tvec` 是物体原点在相机坐标系中的位置，单位与 `object_points` 相同；`ok=True` 只表示算法找到了解，不代表结果一定正确。

## 12. 平面 PnP 的歧义与验证

四个点全部共面时，可能存在两个重投影误差相近的候选姿态。`SOLVEPNP_IPPE` 针对平面点集，但最终仍应结合几何条件筛选。

至少检查：

1. 对应点顺序是否一致；
2. 所有目标点的 $Z_c$ 是否为正；
3. 重投影点是否贴近人工标注；
4. 物体尺寸和 `tvec` 是否使用同一单位；
5. 法向方向是否符合物体坐标约定；
6. 相机内参和畸变参数是否可信。

重投影误差小只能说明图像上的吻合程度较好，不能单独证明真实距离和焦距准确。

## 13. 深度误差为什么会放大

标靶近似正对相机时，真实宽度 $L$、像素宽度 $l$ 与深度 $Z$ 近似满足：

$$Z\approx\frac{f_xL}{l}.$$

因此：

$$
\frac{\partial Z}{\partial l}=-\frac{Z^2}{f_xL},\qquad
|\Delta Z|\approx\frac{Z^2}{f_xL}|\Delta l|.
$$

目标越远、在图像中越小，固定像素误差造成的深度误差越严重。视频中逐帧检测可能出现姿态跳变，需要结合时间滤波、上一帧结果和合理的运动约束。

## 14. 常见错误清单

### 图像和颜色

- 把 `(x, y)` 写成 `image[x, y]`。
- 忘记 OpenCV 使用 BGR。
- 用 `uint8` 直接做通道相减。
- 认为颜色掩码只会保留目标，不会保留光晕和反光。

### 二值化和 Sobel

- 只在一张图片上调出好看的阈值，就认为算法稳定。
- 把 Sobel 梯度图误认为目标区域掩码。
- 忘记 Sobel 也会放大噪声和纹理。
- 阈值过严导致目标断裂，过松导致轮廓数量暴增。

### 轮廓和 PnP

- 用水平外接矩形处理有旋转的灯条。
- 忘记 ROI 坐标与原图坐标之间的偏移。
- 四个物体点与四个像素点顺序不对应。
- 把 `rvec` 当成旋转矩阵。
- 混淆物体坐标到相机坐标与相机坐标到物体坐标。
- 把 `tvec` 的长度当成物体深度。
- 只看 `ok=True`，不检查重投影、深度和法向。
- 使用未经标定的焦距，却把输出距离当成精确测量。

## 15. 课后复习清单

1. 为什么访问像素时是 `image[y, x]`？
2. 为什么 BGR 通道相减前要转成有符号整数？
3. 二值化为什么会因为曝光变化而突然断裂？
4. Sobel 计算的是什么？它和二值化分别更适合提取什么？
5. `findContours` 的输入是什么？旋转矩形解决了什么问题？
6. `K`、`R`、`t` 分别表示什么？
7. 单应性矩阵为什么只有 8 个自由度？
8. 为什么平面点可以写出 $H=K[r_1\;r_2\;t]$？
9. `solvePnP` 为什么需要三维物体点和二维像素点的对应关系？
10. 为什么重投影误差小仍不能证明相机内参和真实距离一定准确？
