# 圣地巡礼打卡 · Rokid Glasses AIUI 小程序

靠近动漫取景地时，在单绿色眼镜上显示该场景截图的**轮廓线**，对着轮廓找角度，单击触控板拍照。

在 AIUI Studio 里用 “Import from GitHub” 导入：`https://github.com/cnYui/seichi-glasses/tree/main/agent`（目标 AIUI 0.18.0）。

## 用法

- 权限：定位（由手机 Hi Rokid 提供）、摄像头。
- 说作品名即可添加作品（用 Bangumi 搜索）。默认带《吹响吧！上低音号》。
- 列表按距离排序；滑动选择，单击打开。进入打卡点范围会自动弹出轮廓。
- 轮廓页：单击拍照，滑动换点，返回键回列表。
- “在我这里放测试点”可以在任何地方走一遍流程；“定位诊断”看定位精度。
- 照片只存在小程序内部存储，暂时不能导出到手机相册。

## 数据与署名

点位与截图来自 [Anitabi](https://anitabi.cn/map) 的贡献者（接口不可用时读取第三方备份
[Xmader/anitabi_backup](https://github.com/Xmader/anitabi_backup)），按
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 署名、非商业、相同方式共享使用；
截图版权归原权利方，仅用于场景对照。本仓库不包含任何动漫截图。内置测试街景是程序绘制的原创图。

## 状态

在 AIUI Studio 模拟器里验证过：取点位、取截图现算轮廓、模拟定位后自动弹出、翻页返回、用测试图拍照。
定位精度、镜片上的显示效果、真实拍照和性能还没有在眼镜上验证。
