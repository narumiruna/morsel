# 字幕跑完，先別開燈

**碼頭露天戲院**　`19:00` 開場 → `21:10` 末班車

> 「導讀可以短一點。《渡口》最後那七秒，一秒都別剪。」——外婆

## 放映時間軸

```vega-lite
{
  "description": "19:00 開始導讀，接著連映三部短片，20:56 散場，21:08 抵達月台。",
  "width": "container",
  "height": 218,
  "data": {"values": [
    {"段落": "映前導讀", "開始": 0,   "結束": 14,  "分鐘": 14},
    {"段落": "鹽花",     "開始": 14,  "結束": 46,  "分鐘": 32},
    {"段落": "造船的人", "開始": 46,  "結束": 92,  "分鐘": 46},
    {"段落": "渡口",     "開始": 92,  "結束": 116, "分鐘": 24},
    {"段落": "走到月台", "開始": 116, "結束": 128, "分鐘": 12}
  ]},
  "encoding": {
    "y": {"field": "段落", "type": "nominal", "sort": null,
      "axis": {"title": null, "domain": false, "ticks": false, "labelPadding": 10, "labelFontSize": 13}},
    "x": {"field": "開始", "type": "quantitative", "scale": {"domain": [0, 130]},
      "axis": {"title": null, "domain": false, "ticks": false, "labelPadding": 9,
        "values": [0, 30, 60, 90, 130], "labelFontSize": 12,
        "labelExpr": "(19 + floor(datum.value / 60)) + ':' + format(datum.value % 60, '02d')"}}
  },
  "layer": [
    {
      "mark": {"type": "bar", "size": 28, "cornerRadius": 5},
      "encoding": {
        "x2": {"field": "結束"},
        "color": {"field": "段落", "type": "nominal", "sort": null, "legend": null,
          "scale": {"range": ["#586a80", "#08796e", "#3165b3", "#ad4721", "#586a80"]}}
      }
    },
    {
      "transform": [{"calculate": "(datum['開始'] + datum['結束']) / 2", "as": "中點"}],
      "mark": {"type": "text", "color": "white", "fontSize": 12, "fontWeight": "bold"},
      "encoding": {
        "x": {"field": "中點", "type": "quantitative"},
        "text": {"field": "分鐘", "type": "quantitative"}
      }
    }
  ],
  "config": {"view": {"stroke": null}}
}
```

每段以分鐘計。導讀從 ~~18 分鐘~~ 縮到 **14 分鐘**，三部片照常播完，散場後還能趕上末班車。

| 時段 | 節目 | 時長 |
| :--- | :--- | ---: |
| 19:00–19:14 | 映前導讀 | 14 分 |
| 19:14–19:46 | 《鹽花》 | 32 分 |
| 19:46–20:32 | 《造船的人》 | 46 分 |
| 20:32–20:56 | **《渡口》** | 24 分 |

## 導讀最多能講多久？

開場到發車共 130 分鐘。先算三部片的總長 $F$，再預留步行 12 分鐘和上車 2 分鐘。

$$
\begin{aligned}
F &= 32 + 46 + 24 = 102 \\
T_{\max} &= 130 - F - 12 - 2 \\
         &= \boxed{14}
\end{aligned}
$$

[開啟全頁互動試算器](/example?format=html)，換個開場時間，看看還能留幾分鐘給導讀。

## 如果開場延誤了

```mermaid
flowchart TD
  A{晚了多久？} -->|14 分鐘內| B[縮短導讀]
  A -->|超過 14 分鐘| C[安排接駁]
  B --> D[播完片尾再開燈]
  C --> D
  class D ndv-emphasis
```

## 用 JavaScript 核對時間

```js
const films = 32 + 46 + 24
const budget = 130 - 12 - 2
const max = budget - films

function plan(delay) {
  const min = max - delay
  if (min < 0) {
    return "安排接駁"
  }
  if (min === 0) {
    return "直接開演"
  }
  return `導讀 ${min} 分鐘`
}

plan(5)   // 導讀 9 分鐘
plan(14)  // 直接開演
plan(15)  // 安排接駁
```

## 放映員交接

- [x] **18:40**　試音，確認末班車時間
- [x] **19:14**　結束導讀，播放《鹽花》
- [x] **20:56**　等片尾播完再開燈
- [ ] **21:10**　收好銀幕，歸還放映室鑰匙

最後一個字幕消失，鏡頭晃了兩下。一個年輕人從銀幕外跑進來，牽住了外婆的手。

> 「全鎮的人他都拍過。」外婆說，「他自己就這七秒。」
