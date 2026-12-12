// "你知道吗" tips and the "千万别点" (don't click!) easter egg.
import { h, html } from './dom.js';
import { icon } from './icons.js';
import { blockSvg, BLOCK_TYPES } from './blocks.js';
import { getLanguage } from './i18n.js';
import { toast } from './ui.js';

const TIPS_ZH = [
  '按 F3 + H 可以显示物品的高级提示信息，包括耐久度和物品 ID。',
  '按 F3 + B 可以显示实体碰撞箱，调试红石机器很好用。',
  '在启动器「插件源」里添加任意 JSON 地址，就能接入第三方插件市场。',
  '实例之间完全隔离：每个实例都有自己的存档、模组和设置。',
  '中国大陆用户可以在 设置 → 下载 中切换到 BMCLAPI 镜像，下载速度更快。',
  '苹果芯片的 Mac 上运行旧版本时，启动器会自动使用 Rosetta 2 和 x64 Java。',
  '游戏崩溃时，启动器会自动分析日志并给出可能的原因。',
  '插件可以修改启动参数、添加页面、注册登录方式，甚至替换整个界面主题。',
  '把 .mrpack 整合包拖进「下载」页面即可一键导入。',
  '在实例设置里填写服务器地址，启动后就会自动进入服务器。',
  '「服务器同步」可以让玩家在启动前自动同步服务器要求的模组。',
  'OpenCraft 联机默认关闭，开启前需要阅读并同意用户协议。',
  '钻石最常出现在 Y=-59 附近（1.18 及以后版本）。',
  '苦力怕被闪电击中会变成高压苦力怕，爆炸威力翻倍。',
  '在下界走 1 格，相当于在主世界走 8 格。',
  '给狼喂骨头就能驯服它，给它带上项圈后它会一直跟着你。',
  '对着村民按 Shift+右键 什么也不会发生，但对着鹦鹉放唱片它们会跳舞。',
  '把南瓜戴在头上，看末影人就不会激怒它们。',
  '「千万别点」按钮……真的千万别点。',
];

const TIPS_EN = [
  'Press F3 + H to show advanced tooltips with durability and item IDs.',
  'Press F3 + B to show hitboxes – great for debugging redstone.',
  'Add any JSON URL under Plugins → Sources to use a third-party plugin market.',
  'Instances are fully isolated: each has its own saves, mods and settings.',
  'On Apple silicon, old versions automatically run with Rosetta 2 and x64 Java.',
  'When the game crashes, the launcher analyses the log and suggests a cause.',
  'Plugins can change launch arguments, add pages, register login methods and even replace the whole theme.',
  'Drop a .mrpack modpack onto the Download page to import it.',
  'Server sync keeps players’ mods in line with what the server requires.',
  'OpenCraft Network is off by default and needs you to accept the terms first.',
  'Diamonds are most common around Y=-59 (1.18+).',
  'One block in the Nether equals eight blocks in the Overworld.',
  'Wear a carved pumpkin to look at Endermen safely.',
  'The “Don’t click” button… really, don’t click it.',
];

export function tips() {
  return getLanguage() === 'zh-CN' ? TIPS_ZH : TIPS_EN;
}

export function randomTip(prev) {
  const list = tips();
  let tip;
  do tip = list[Math.floor(Math.random() * list.length)];
  while (list.length > 1 && tip === prev);
  return tip;
}

/** A "你知道吗" card that rotates tips. */
export function tipCard() {
  const zh = getLanguage() === 'zh-CN';
  const text = h('div', { class: 'tip-text' }, randomTip());
  const holder = h(
    'div',
    { class: 'card tip-card' },
    html(`<div class="qi">${icon('info')}</div>`),
    h('div', { class: 'grow' }, h('div', { style: { fontWeight: 700, marginBottom: '4px' } }, zh ? '你知道吗？' : 'Did you know?'), text),
    h('button', {
      class: 'btn sm ghost icon-only',
      html: icon('refresh'),
      title: zh ? '换一条' : 'Next',
      onclick: () => {
        text.textContent = randomTip(text.textContent);
        text.style.animation = 'none';
        void text.offsetWidth;
        text.style.animation = '';
      },
    })
  );
  return holder;
}

/* ------------------------------------------------------------------ */
/* 千万别点                                                              */
/* ------------------------------------------------------------------ */
let clicks = 0;

function rainBlocks() {
  for (let i = 0; i < 40; i++) {
    const el = html(blockSvg(BLOCK_TYPES[Math.floor(Math.random() * BLOCK_TYPES.length)], 'fx-block'));
    el.style.left = `${Math.random() * 100}vw`;
    el.style.animationDuration = `${1.8 + Math.random() * 2.2}s`;
    el.style.animationDelay = `${Math.random() * 1.5}s`;
    document.body.append(el);
    setTimeout(() => el.remove(), 6000);
  }
}

function timed(cls, ms) {
  document.documentElement.classList.add(cls);
  setTimeout(() => document.documentElement.classList.remove(cls), ms);
}

const EFFECTS = [
  { zh: '都说了千万别点！', en: 'I told you not to click!', run: () => timed('fx-shake', 1600) },
  { zh: '下雨了……下的是方块。', en: 'It’s raining… blocks.', run: rainBlocks },
  { zh: '世界颠倒了！5 秒后恢复。', en: 'The world is upside down! Back in 5 s.', run: () => timed('fx-flip', 5000) },
  { zh: '彩虹模式启动 🌈', en: 'Rainbow mode 🌈', run: () => timed('fx-rainbow', 6000) },
  { zh: '启动器被缩小药水击中了。', en: 'The launcher drank a potion of shrinking.', run: () => timed('fx-tiny', 3000) },
  { zh: '颜色被苦力怕炸没了。', en: 'A creeper blew the colours away.', run: () => timed('fx-gray', 4000) },
  {
    zh: '今日人品：',
    en: 'Today’s luck: ',
    run: (e) => {
      const d = new Date();
      const seed = d.getFullYear() * 1000 + d.getMonth() * 40 + d.getDate();
      const v = ((seed * 9301 + 49297) % 233280) % 101;
      e.msg += `${v}${v > 80 ? ' 🎉' : v < 20 ? ' 😱' : ''}`;
    },
  },
];

export function dontClick() {
  clicks += 1;
  const zh = getLanguage() === 'zh-CN';
  if (clicks === 10) {
    toast(zh ? '你已经点了 10 次了，真的不打算停下来吗？' : 'Ten clicks already. Really?', 'warn');
  }
  const fx = EFFECTS[Math.floor(Math.random() * EFFECTS.length)];
  const e = { msg: zh ? fx.zh : fx.en };
  fx.run(e);
  toast(e.msg, 'info');
}

export function dontClickButton(cls = 'btn sm') {
  const zh = getLanguage() === 'zh-CN';
  return h('button', { class: `${cls} danger`, onclick: dontClick, title: zh ? '真的千万别点' : 'Really, don’t' }, html(icon('alert')), zh ? '千万别点' : 'Don’t click');
}
