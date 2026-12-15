# Minecraft API 访问申请：填写草稿

这份是给你复制粘贴用的。我没有打开表单（它需要登录，而且是动态页面），所以没法逐题对照。下面按这类申请表的常见问题来写，题目顺序可能和实际表单不一样，**请按表单里的题目对号入座**。

方括号 `[ ]` 里的内容只有你自己知道，需要你自己填。

---

## 提交前先在 Azure 门户准备好

1. 打开 https://entra.microsoft.com，进入「应用注册」，点「新注册」：
   - 名称：`Open Craft Launcher`
   - 支持的账户类型：**仅限个人 Microsoft 帐户**（对应 `consumers`）
   - 重定向 URI：留空即可（我们用的是设备代码流）
2. 创建后进入该应用的「身份验证」，把「**允许公共客户端流**」设为 **是**（设备代码登录必须开）。
3. 记下「**应用程序(客户端) ID**」，表单里要填。

---

## 常见题目和建议答案

**Email / 联系邮箱**
`[你的邮箱]`

**Application (Client) ID / 应用程序（客户端）ID**
`[Azure 里的客户端 ID，形如 xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx]`

**Tenant ID / 租户 ID**（如果有这题）
`[Azure 应用「概述」页里的目录(租户) ID]`

**Application name / 应用名称**
`Open Craft Launcher`

**Website or source code / 网站或源码地址**
`https://github.com/errormoonlight1225/OpenCraft-Launcher`

**What type of application is this? / 应用类型**
Minecraft: Java Edition launcher（第三方启动器）

**Describe your application / 应用描述**（英文，审核方读英文更快）

> Open Craft Launcher is a free, open-source (MIT) desktop launcher for Minecraft: Java Edition, available for Windows, macOS and Linux (x64 and arm64). It installs game versions and mod loaders (Fabric, Quilt, Forge, NeoForge), manages instances, mods and Java runtimes, and launches the game.
>
> Players sign in with their own Microsoft account so the launcher can start the game with their Minecraft profile. Sign-in uses the OAuth 2.0 device code flow against the `consumers` endpoint, with the `XboxLive.signin offline_access` scopes. The launcher then calls Xbox Live (user.auth.xboxlive.com), XSTS (xsts.auth.xboxlive.com) and `api.minecraftservices.com/authentication/login_with_xbox`, and reads `/minecraft/profile` to get the player's name, UUID and skin.
>
> Tokens are stored only on the user's own computer and are sent only to Microsoft, Xbox Live and Minecraft services. The launcher does not run a backend that collects Microsoft credentials or tokens, does not sell or share user data, and does not allow playing without owning the game.

**Which Minecraft APIs / scopes do you need? / 需要哪些接口**
`api.minecraftservices.com/authentication/login_with_xbox`, `api.minecraftservices.com/minecraft/profile` (and entitlements if asked: `api.minecraftservices.com/entitlements/mcstore`). OAuth scopes: `XboxLive.signin offline_access`.

**How many users do you expect? / 预计用户数**
`[如实填写，比如 "Small, < 1,000 at launch"]`

**Is the application open source? / 是否开源**
Yes — MIT License, https://github.com/errormoonlight1225/OpenCraft-Launcher

**Does it store or transmit user data? / 是否存储或传输用户数据**
> Only locally. The refresh token and Minecraft access token are saved in the launcher's data folder on the user's machine and are used to refresh the session. They are never sent to the launcher's developers or any third-party server.

**Agree to the Minecraft EULA / Usage Guidelines / 同意条款**
勾选同意（提交前自己读一遍）。

---

## 审核通过后

把客户端 ID 填进 GitHub 仓库的 Actions 变量：Settings → Secrets and variables → Actions → **Variables** 标签页，新建 `OCL_MS_CLIENT_ID`。下次发版，正版登录就能用了。

（注意：客户端 ID 本身不是机密，放在「Variables」就行，不必放「Secrets」。）
