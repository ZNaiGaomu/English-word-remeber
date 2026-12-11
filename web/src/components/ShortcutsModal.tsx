import { X, Keyboard } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
}

const GROUPS: { title: string; items: { keys: string[]; desc: string }[] }[] = [
  {
    title: '全局导航与工具',
    items: [
      { keys: ['Ctrl', 'K'], desc: '唤起全局瞬时搜索（搜单词 / 音标 / 词素 / 笔记）' },
      { keys: ['?'], desc: '打开 / 关闭本快捷键速查表' },
      { keys: ['Esc'], desc: '关闭当前弹窗、词素抽屉或搜索框' },
    ],
  },
  {
    title: '词卡放大镜 & 词根探索（支持任意层回溯）',
    items: [
      { keys: ['Backspace'], desc: '深入查看其他词根/关联词后，一键返回上一步（也支持 Alt + ←）' },
      { keys: ['←', '→'], desc: '在当前词族 / 词组 / 笔记列表中切换上一词 / 下一词' },
      { keys: ['R'], desc: '朗读当前单词发音' },
      { keys: ['M'], desc: '一键切换「已掌握」状态' },
      { keys: ['S'], desc: '一键收藏 / 取消标星' },
    ],
  },
  {
    title: '复习测验 & 闪卡模式（全模式支持回看上一题）',
    items: [
      { keys: ['←', '→'], desc: '自由切换上一词 / 下一词或回看上一题解析（触屏支持左右滑动）' },
      { keys: ['Space'], desc: '翻转闪卡揭晓音标、构词与中文释义' },
      { keys: ['R'], desc: '重新朗读当前单词或音标' },
      { keys: ['1', '2', '3'], desc: 'SRS 闪卡翻面后快速评分（忘记 / 模糊 / 掌握），回退后可撤销改评' },
      { keys: ['1', '2', '3', '4'], desc: '词族辨析 / 词素速测 / 音标辨音中快捷选答，Enter 进入下一题' },
    ],
  },
  {
    title: '全局搜索 (Ctrl+K)',
    items: [
      { keys: ['↑', '↓'], desc: '在搜索结果列表上下移动高亮焦点' },
      { keys: ['Enter'], desc: '直接打开当前高亮项' },
    ],
  },
];

export function ShortcutsModal({ open, onClose }: Props) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="快捷键速查表"
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rc-card rounded-3xl shadow-2xl overflow-hidden rc-animate-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b rc-border rc-subtle flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-base">
            <Keyboard className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            键盘快捷键速查表
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 rc-muted hover:text-current cursor-pointer"
            aria-label="关闭快捷键表"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[72vh] overflow-y-auto">
          {GROUPS.map((g) => (
            <div key={g.title} className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                {g.title}
              </h3>
              <div className="divide-y rc-border rounded-xl border rc-border overflow-hidden">
                {g.items.map((item) => (
                  <div
                    key={item.desc}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs rc-subtle/50"
                  >
                    <span className="leading-relaxed">{item.desc}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-2 py-0.5 rounded-md rc-card border rc-border font-mono text-[11px] font-semibold shadow-xs"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
