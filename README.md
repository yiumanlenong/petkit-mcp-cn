# petkit-mcp-cn

> 语言：**中文** | [English](README.en.md)

> **Fork 说明：** 本项目独立维护自 [`dirkjanfaber/mcp-server-petkit`](https://github.com/dirkjanfaber/mcp-server-petkit)，以 `petkit-mcp-cn` 名义发布。它增加了中国大陆机型支持（D4sh/D4H 双仓喂食器）、BLE 饮水机（CTW2/CTW3 等）以及猫厕所。上游 [PR #1](https://github.com/dirkjanfaber/mcp-server-petkit/pull/1) 自 2026-10-23 起一直没有处理，因此这个 fork 让这些修复无需等待即可使用。

[![CI](https://github.com/yiumanlenong/petkit-mcp-cn/actions/workflows/ci.yml/badge.svg)](https://github.com/yiumanlenong/petkit-mcp-cn/actions/workflows/ci.yml)

这是一个面向 [小佩宠物](https://www.petkit.com) 云端 API 的 MCP（Model Context Protocol）服务器。它以 MCP 工具的形式提供 **D4 系列喂食器**（`D4`、`D4H`、`D4S`、`D4SH` —— Fresh Element Solo 及其同系机型）的状态与控制，以及 **BLE 饮水机**（`W4`、`W5`、`CTW2`、`CTW3`）的只读状态。

> **免责声明：** 本项目与小佩宠物没有任何关联、背书或隶属关系。它是一个由满意用户独立开发的社区集成。小佩宠物和 Fresh Element Solo 是其各自所有者的商标。使用本包的风险自负。底层 API 是非官方的、由社区逆向而来 —— 它可能随时变化或失效。

## 工具

| 工具 | 说明 |
|---|---|
| `list_feeders` | 列出所有 Fresh Element Solo 喂食器及其实时状态（余粮/电池/干燥剂状态、童锁/灯光/声音设置、今日出粮总量） |
| `feed_now` | 立即出粮 |
| `update_feeder_setting` | 修改数值类设置（童锁、指示灯、出粮提示音、缺粮报警等） |
| `skip_scheduled_feed` | 跳过今日的某一顿定时投喂（`d4/removeDailyFeed`），不影响周期性计划 |
| `restore_scheduled_feed` | 撤销今日的跳过操作（`d4/restoreDailyFeed`） |
| `list_litter_boxes` | 列出猫厕所及告警、猫砂余量、垃圾袋使用情况（只读） |
| `list_water_fountains` | 列出 BLE 饮水机的电源/电池/滤芯/告警状态及今日水泵运行时长（只读） |

### 设备型号对照

代码里的 `type` 与市售机型对应关系如下。型号代号参考 [homeassistant_petkit 的 Supported Devices wiki](https://github.com/Jezza34000/homeassistant_petkit/wiki/Supported-Devices)，实机验证过的已单独标注。

**喂食器（D4 系列）**

| type | 对应机型 | 仓数 | 摄像头 |
|---|---|---|---|
| `D4` | Fresh Element Solo，喂食器 SOLO 基础版 | 单仓 | 无 |
| `D4H` | YumShare Solo，喂食器 SOLO 可视版（云端设备名 `Feeder SOLO camera`） | 单仓 | 有 |
| `D4S` | Fresh Element Gemini，双子星喂食器（双仓基础版） | 双仓 | 无 |
| `D4SH` | YumShare Dual-hopper，双子星喂食器 2 可视版 | 双仓 | 有 |

`H` 表示可视/摄像头版，`S` 表示双子星双仓版。`D4H` 和 `D4SH` 有实机验证记录；`D4` 和 `D4S` 由命名规律、云端 API 分组和上述参考客户端产品列表推导，中文商品名请以小佩宠物官方叫法为准。单仓与双仓的出粮单位不同，见下文。

**饮水机（BLE）**

| type | 对应机型 | 说明 |
|---|---|---|
| `CTW3` | Eversweet Max，饮水机 MAX | 实机验证，云端设备名 `Fountain MAX`；Max 2 / Max 2 UVC 同属该代号家族 |
| `W5` | Eversweet 系列：Solo 2、3 Pro、3 Pro UVC、5 Mini | 一个代号对应多款产品，未实机验证 |
| `W4` | 未查到可靠产品名 | 参考客户端与 wiki 均未列出，仅知固件字段为字符串 |
| `CTW2` | 未查到可靠产品名 | 参考客户端与 wiki 均未列出 |
| `W7H` | Eversweet ULTRA AI（Wi-Fi 款） | 本项目未实现，云端控制走 `w7h/controlDevice` |

**猫厕所**

| type | 对应机型 | 说明 |
|---|---|---|
| `T3` | PuraX | 参考客户端 wiki |
| `T4` | PuraMax / PuraMax 2 | 参考客户端 wiki |
| `T5` | Purobot Max Pro / Max Pro 2 | 参考客户端 wiki |
| `T6` | Purobot Ultra，全自动猫厕所 ULTRA | 实机验证，云端设备名 `Smart litter box ULTRA` |
| `T7` | Purobot Crystal Duo | 参考客户端 wiki |

### 出粮份数

`feed_now` 使用的是**份** —— 一份就是 App 里说的「一份」。云端每份对应的原始数值因机型而异，因此不对外暴露：

| 喂食器 | 每份对应的原始数值 | 单次可投喂份数 |
|---|---|---|
| `D4` / `D4H` | 10（云端接受 10/20/30/40/50） | 1-5 |
| `D4S` / `D4SH` | 1（云端接受 1-10） | 1-10 |

2026-10-23 实机验证：向 D4SH 发送 10 个原始单位会出 **十份**而不是一份 —— 两个系列的单位并不通用，本服务器的早期版本在这里出过错。

双仓喂食器（`D4S`、`D4SH`）会把一顿饭分摊到两个仓，因此 `feed_now` 还需要传 `hopper`（`1` 或 `2`），并且始终发送 `amount1`/`amount2`（不用的那个仓填 0）。只发 `amount` 的请求云端会接受，但不会出粮。它们的计划总量按两个仓相加上报，余粮取较空的那个仓，双仓投喂按两仓之和计算。

### 出粮统计按设备而非按猫

`list_feeders` 还会返回 `feedPlanToday`：来自喂食器周计划（`d4/device_detail` 的 `multiFeedItem`）的今日定时投喂，每一项都带有可读的 `time`、供 `skip_scheduled_feed` 使用的 `feedTime`（自零点起的秒数）、以 `feed_now` 单位为单位的份数 `amount`，以及餐次名称 `name`。

`list_feeders` 的 `fedToday`/`fedTodayScheduled`/`fedTodayExtra`/`fedTodayPlanned`/`dispensesToday`/`feedTimesToday` 字段反映的是每一台*物理喂食器*的出粮量 ——小佩宠物无法把一次出粮归因到某一只猫。如果你的猫互相抢食，这些数字并不能告诉你某只猫到底吃了多少。

### 常用设置键

| 键 | 含义 |
|---|---|
| `manualLock` | 童锁（0/1） |
| `lightMode` | 指示灯 |
| `feedSound` | 出粮提示音（0/1） |
| `foodWarn` | 缺粮报警（0/1） |

设备通过 `list_feeders` 上报的其他数值型键可能也可用，但尚未确认。

### 设备故障

故障在喂食器上表现为 `error` 和 `faults` 码列表（正常时是 `null` / `[]`）。小佩宠物只在出问题时下发这四个平铺的 `state` 字段：

| 字段 | 示例 |
|---|---|
| `errorCode` | `blk_d` |
| `errorMsg` | `Food has piled up at the dispenser chute. Please clean it.` |
| `errorLevel` | `2` |
| `errorDetail` | 更长的建议（例如少食多餐） |

卡粮的喂食器仍然*会接受* `feed_now` —— 只是会把粮堆在出粮口 —— 因此 `feed_now` 会先读取设备状态，在报告故障时用设备自己的提示信息拒绝出粮。这个预检是尽力而为的：如果读取失败，不会因此阻止出粮。

猫厕所和饮水机使用不同的字段 —— 用布尔值（`boxFull`、`sandLack`、`filterWarning`、`lackWarning` 等）代替错误信封，也没有提示文本。各机型上报的完整字段清单以及刻意未映射的部分，见 [docs/device-faults.md](docs/device-faults.md)。

## 饮水机

`list_water_fountains` 从 `<type>/deviceData` 读取 **BLE** 饮水机（`W4`、`W5`、`CTW2`、`CTW3`）：电源/运行/暂停状态、电池、滤芯寿命及滤芯/低水位/故障/低电量告警、今日水泵运行时长（分钟）、勿扰模式和灯环设置。

它是**刻意只读的**：小佩宠物只接受通过 BLE 中转下发的饮水机指令（`ble/connect` + `ble/controlDevice`，携带十六进制帧），这需要一个位于饮水机信号范围内的 BLE 客户端 —— 服务端 MCP 客户端做不到这一点。W7H 是 Wi-Fi 机型，理论上可以从云端控制，但目前尚未实现。端点分析、真实载荷和注意事项（`-1` 哨兵值、滤芯百分比语义、共享设备出现在多个家庭组）见 [docs/water-fountain-api.md](docs/water-fountain-api.md)。

## 配置

启动服务器前设置以下环境变量：

```bash
export PETKIT_EMAIL="13800000000"   # 中国区填手机号，见下
export PETKIT_PASSWORD="yourpassword"
export PETKIT_REGION="China"   # 地区名必须与 regionservers 接口返回的一致；
                               # 服务器发 en-US 请求头，返回的是英文名，所以这里是 "China" 而不是 "中国"
export PETKIT_TIMEZONE="Asia/Shanghai"   # 可选，默认使用主机时区
export PETKIT_SESSION_FILE="$HOME/.petkit-mcp-cn/session.json"   # 可选，登录 session 缓存位置
```

**注意：**中国区账号用**手机号**登录，而不是邮箱 —— `PETKIT_EMAIL` 填注册小佩宠物时用的手机号；用邮箱登录会报 125「手机号未注册」。

**注意：**小佩宠物账号密码长度限制为 6-14 位。更长的密码会以通用的「用户名或密码错误」提示登录失败，与真正的密码错误无法区分 —— 如果登录意外失败，先检查这一点。

**登录报 122「用户名或密码不正确」排查：**先确认 `PETKIT_EMAIL` 填的是纯手机号（不带 `86-` 前缀）、`PETKIT_REGION` 填 `China`（不是「中国」）、密码 6-14 位且与 App 里一致。2026-12-24 实测大陆区手机号副号全新密码登录正常；若 App 能登录而这里报 122，改过密码后先在 App 退出重登确认新密码可用，再更新 `PETKIT_PASSWORD` 并删掉旧 session 缓存重试。

**Session 缓存：**登录后返回的 session 有效期约 36 小时，服务器会把它存到 `~/.petkit-mcp-cn/session.json`（仅所有者可读，`PETKIT_SESSION_FILE` 可改位置，设为空字符串则禁用）。下次启动直接复用 session，不再重新登录 —— 小佩宠物账号只允许一个会话，重新登录会把手机 App 踢下线，复用 session 则不会。session 过期、或手机 App 先登录导致它失效时，下次调用会自动重新登录一次（顶掉 App 一次），然后重新缓存。

**推荐：用小号接入。** Session 缓存只能减少顶号次数，根治不了：小佩一个账号只允许一个会话，主号同时给手机 App 和 MCP 用，两边登录就会互相顶下线（实测：主号在 App 上登录一次，缓存的 session 立即失效）。彻底的办法是另注册一个小号专门给 MCP 用：

1. 用另一个手机号注册一个小佩账号（中国区账号是手机号注册、手机号登录）。
2. 主号在 App 里把设备共享给小号：打开小佩宠物 → 右上角 + → 选择要共享的设备 → 设置 → 共享。
3. MCP 用小号的手机号和密码登录（`PETKIT_EMAIL` 填小号手机号）。

小号和主号是两个独立的账号和会话，互不干扰，App 再也不会被顶下线。共享的设备会出现在小号的家庭分组里，服务器读取时会自动去重。注意：小号能看到什么、能不能远程出粮或改投喂计划，取决于共享时给的权限，主号可以随时收回共享。

## 在 Claude Desktop 中使用

添加到你的 `claude_desktop_config.json`：

```json
{
  "mcpServers": {
    "petkit": {
      "command": "npx",
      "args": ["petkit-mcp-cn"],
      "env": {
        "PETKIT_EMAIL": "13800000000",
        "PETKIT_PASSWORD": "yourpassword",
        "PETKIT_REGION": "China"
      }
    }
  }
}
```

## 远程使用：claude.ai 连接器（HTTP + OAuth）

要在 claude.ai 和 Claude 手机 App 中使用，在一台常开的机器上以 HTTP 模式运行服务器，并添加为自定义连接器。claude.ai 从公网连接，因此服务器需要一个公开的 `https://` 地址。Cloudflare Tunnel 或 Tailscale Funnel 可以在不开放路由器端口的情况下提供这个地址（见下文）。

HTTP 模式是单用户的：当你连接 Claude 时，服务器会显示一个页面要求输入**所有者口令**。任何知道口令的人都可以授权客户端，任何持有 token 的人都可以出粮或修改投喂计划 —— 请设置一个足够强的口令。

```bash
npx petkit-mcp-cn --http   # 或设置 MCP_TRANSPORT=http
```

| 变量 | 默认值 | 说明 |
|----------|---------|-|
| `MCP_PUBLIC_URL` | （必填） | claude.ai 访问服务器所用的 `https://` 地址 |
| `MCP_OWNER_PASSWORD` | （必填） | 授权 Claude 用的口令，至少 12 个字符 |
| `MCP_HOST` | `127.0.0.1` | 监听的接口；Docker 镜像设置为 `0.0.0.0` |
| `MCP_PORT` | `3000` | |
| `MCP_STATE_FILE` | `~/.petkit-mcp-cn/oauth-state.json` | 已注册客户端和 refresh-token 哈希，让 Claude 在重启后保持连接 |

另外还需要[配置](#配置)中的 `PETKIT_*` 变量。

### Docker（例如在树莓派上）

每次发布都会推送 `ghcr.io/yiumanlenong/petkit-mcp-cn` 的 amd64、arm64 和 arm/v7（32 位 Raspberry Pi OS）镜像，带版本号和 `latest` 标签。把小佩宠物和 `MCP_*` 设置放进 compose 文件同目录的 `.env` 文件（`chmod 600 .env`），然后用下面两种方案之一为服务器提供公开地址。

仅靠 ZeroTier 或普通 Tailscale 这类私有 overlay 网络是不够的：claude.ai 是从 Anthropic 的服务器连接的，而不是从你的设备。

#### 方案一：Cloudflare Tunnel（需要一个托管在 Cloudflare 的域名）

在服务器旁运行 Cloudflare Tunnel 时无需暴露任何端口：在 Cloudflare 面板中进入 **Zero Trust → Networks → Tunnels**，创建一个 Cloudflared 隧道，把它的公网主机名指向 `http://petkit-mcp:3000`（服务类型 HTTP）。把隧道 token 写进 `.env` 的 `TUNNEL_TOKEN`：

```yaml
# docker-compose.yml
services:
  petkit-mcp:
    image: ghcr.io/yiumanlenong/petkit-mcp-cn:latest   # 也可固定版本，例如 :0.1.0
    restart: unless-stopped
    env_file: .env   # PETKIT_*、MCP_PUBLIC_URL、MCP_OWNER_PASSWORD
    volumes:
      - petkit-data:/data
  cloudflared:
    image: cloudflare/cloudflared:latest
    command: tunnel run
    restart: unless-stopped
    environment:
      TUNNEL_TOKEN: ${TUNNEL_TOKEN}
volumes:
  petkit-data:
```

不要在主机名前面加 Cloudflare Access：claude.ai 无法越过它的登录页，而所有者口令已经保护了服务器。

#### 方案二：Tailscale Funnel（无需域名）

Tailscale Funnel 会给树莓派一个公开的 `https://<机器名>.<tailnet>.ts.net` 地址。它可以和 ZeroTier 或其他 VPN 共存。

1. 在树莓派上安装 Tailscale 并登录：
   `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up`
2. 在 Tailscale 管理后台启用 **MagicDNS** 和 **HTTPS Certificates**（在 DNS 下），并允许该机器使用 Funnel。如果尚未允许，`tailscale funnel` 会给出开启链接。
3. 只在回环地址上暴露服务器端口，让 Funnel 成为唯一入口：

   ```yaml
   # docker-compose.yml
   services:
     petkit-mcp:
       image: ghcr.io/yiumanlenong/petkit-mcp-cn:latest
       restart: unless-stopped
       env_file: .env   # PETKIT_*、MCP_PUBLIC_URL、MCP_OWNER_PASSWORD
       ports:
         - "127.0.0.1:3000:3000"
       volumes:
         - petkit-data:/data
   volumes:
     petkit-data:
   ```

4. 启动 funnel（设置会在重启后保留）：
   `sudo tailscale funnel --bg 3000`。`tailscale funnel status` 会显示公开地址。
   把它写进 `.env` 的 `MCP_PUBLIC_URL`，然后运行 `docker compose up -d`。

地址里包含机器名，所以想要更好看的地址就先重命名机器。以后改地址意味着要更新 `MCP_PUBLIC_URL` 并重新连接 Claude。

#### 两种方案都要做

连接 Claude 之前先检查公开地址：

```bash
curl https://<你的公开主机>/.well-known/oauth-authorization-server
```

它应该返回 JSON，其中 `issuer` 与 `MCP_PUBLIC_URL` 一致。刚启用的 Funnel 可能需要一分钟才开始响应。

用 `docker compose pull && docker compose up -d` 更新。如果想自己构建镜像，把 `image:` 换成 `build: https://github.com/yiumanlenong/petkit-mcp-cn.git`。

服务器信任一跳代理（前置隧道传来的 `X-Forwarded-For`）用于限流。请不要再额外把它的端口直接暴露到公网。

### 连接 Claude

在 claude.ai 中：**Settings → Connectors → Add custom connector**，地址为
`https://<你的公开主机>/mcp`。Claude 会自动注册、打开口令页面，允许之后工具就会出现在 claude.ai 和手机 App 中。

**小佩宠物一个账号只允许一个会话。** 服务器登录会把小佩宠物App 踢下线（反之亦然）；被踢之后服务器会自己重新登录，但服务器重启或会话过期时，App 还是会要求你重新登录。在同一账号上同时运行 stdio 服务器、Node-RED 的小佩宠物节点或第二个 HTTP 实例，会让它们轮流把对方踢下线。

## 参考资料

- 持续维护的参考客户端（Python）—— https://github.com/Jezza34000/py-petkit-api —— 已验证可用的客户端指纹和当前端点常量的来源
- 协议笔记更完整的 Node-RED 姊妹包 —— [`node-red-contrib-petkit`](https://github.com/dirkjanfaber/node-red-contrib-petkit) 的 `CLAUDE.md`
