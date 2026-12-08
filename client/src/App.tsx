import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, fileToBase64 } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

type SpaceSummary = ApiResponse<typeof api, "listSpaces">["spaces"][number];
type SpaceDetail = ApiResponse<typeof api, "getSpace">;
type Dish = SpaceDetail["dishes"][number];
type Reminder = SpaceDetail["reminders"][number];

const CATEGORIES = ["家常菜", "主食", "肉菜", "素菜", "汤羹", "海鲜", "小吃", "外卖", "火锅烧烤", "饮品甜点"];
const MEALS = ["早餐", "午餐", "晚餐", "夜宵"];
const WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: "一" },
  { value: 2, label: "二" },
  { value: 3, label: "三" },
  { value: 4, label: "四" },
  { value: 5, label: "五" },
  { value: 6, label: "六" },
  { value: 0, label: "日" },
];

function nextOccurrence(r: Reminder): Date | null {
  if (!r.enabled) return null;
  const [h = 0, m = 0] = r.time.split(":").map(Number);
  const now = new Date();
  for (let offset = 0; offset < 8; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, h, m, 0, 0);
    if (d.getTime() <= now.getTime()) continue;
    if (r.days.includes(d.getDay())) return d;
  }
  return null;
}

function formatNext(d: Date | null): string {
  if (!d) return "已暂停";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dayLabel = sameDay ? "今天" : d.toDateString() === tomorrow.toDateString() ? "明天" : `周${"日一二三四五六"[d.getDay()]}`;
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const diffMin = Math.round((d.getTime() - now.getTime()) / 60000);
  const rel = diffMin < 60 ? `${diffMin} 分钟后` : diffMin < 1440 ? `约 ${Math.floor(diffMin / 60)} 小时后` : "";
  return `下一次：${dayLabel} ${hh}:${mm}${rel ? `（${rel}）` : ""}`;
}

function isDueSoon(r: Reminder): boolean {
  if (!r.enabled) return false;
  const [h = 0, m = 0] = r.time.split(":").map(Number);
  const now = new Date();
  if (!r.days.includes(now.getDay())) return false;
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  const diff = t.getTime() - now.getTime();
  return diff <= 30 * 60000 && diff >= -60 * 60000;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/* ---------------------------------- App ---------------------------------- */

export function App() {
  const [view, setView] = useState<{ kind: "home" } | { kind: "space"; id: number }>(() => {
    const saved = Number(localStorage.getItem("meal-last-space") ?? "");
    return saved > 0 ? { kind: "space", id: saved } : { kind: "home" };
  });
  const [me, setMe] = useState<string>(() => localStorage.getItem("meal-me") ?? "");

  useEffect(() => {
    if (view.kind === "space") localStorage.setItem("meal-last-space", String(view.id));
  }, [view]);

  const changeMe = (name: string) => {
    setMe(name);
    localStorage.setItem("meal-me", name);
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {view.kind === "home" ? (
        <HomeView
          me={me}
          onMeChange={changeMe}
          onOpen={(id) => setView({ kind: "space", id })}
        />
      ) : (
        <SpaceView
          spaceId={view.id}
          me={me}
          onMeChange={changeMe}
          onBack={() => {
            localStorage.removeItem("meal-last-space");
            setView({ kind: "home" });
          }}
        />
      )}
    </div>
  );
}

/* --------------------------------- Home ---------------------------------- */

function HomeView({
  me,
  onMeChange,
  onOpen,
}: {
  me: string;
  onMeChange: (n: string) => void;
  onOpen: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const spaces = useQuery({ queryKey: ["spaces"], queryFn: () => api.listSpaces({}) });
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [code, setCode] = useState("");
  const [formError, setFormError] = useState("");

  const create = useMutation({
    mutationFn: async () =>
      await api.createSpace({ name: name.trim(), description: desc.trim(), creatorName: me.trim() }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["spaces"] });
      setShowCreate(false);
      setName("");
      setDesc("");
      setFormError("");
      onOpen(res.id);
    },
    onError: (e) => setFormError(e.message),
  });

  const join = useMutation({
    mutationFn: async () => await api.joinSpace({ inviteCode: code.trim(), memberName: me.trim() }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["spaces"] });
      setShowJoin(false);
      setCode("");
      setFormError("");
      onOpen(res.spaceId);
    },
    onError: (e) => setFormError(e.message),
  });

  const submitCreate = () => {
    if (!me.trim()) return setFormError("先在上方填一下你的名字，成员们才知道是谁建的空间。");
    if (!name.trim()) return setFormError("给空间起个名字吧，比如「我家餐桌」。");
    setFormError("");
    create.mutate();
  };

  const submitJoin = () => {
    if (!me.trim()) return setFormError("先在上方填一下你的名字，再加入空间。");
    if (!code.trim()) return setFormError("请填写邀请码。");
    setFormError("");
    join.mutate();
  };

  return (
    <main className="mx-auto w-full max-w-2xl px-4 pb-16">
      <header className="pt-8 pb-2">
        <p className="text-sm font-medium tracking-wide text-[var(--accent)]">多人共享菜单 · 一起决定每一顿</p>
        <h1 className="font-display mt-2 text-4xl font-black leading-tight">这顿，吃什么？</h1>
        <p className="mt-3 text-base leading-relaxed text-[var(--dim)]">
          建一个空间，把大家的拿手菜和真实照片都放进同一份菜单里。到饭点不用再在群里刷屏问，点一下就选出来。
        </p>
      </header>

      <section aria-label="我的名字" className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <label htmlFor="me-name" className="text-sm font-semibold">先告诉大家你是谁</label>
        <p className="mt-1 text-sm text-[var(--dim)]">上传菜品、投票和抽选时，会标注是你的操作。</p>
        <input
          id="me-name"
          {...FIELDS.createSpace.creatorName}
          value={me}
          onChange={(e) => onMeChange(e.target.value)}
          placeholder="比如：小凯"
          className="mt-3 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
        />
      </section>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => { setShowCreate((v) => !v); setShowJoin(false); setFormError(""); }}
          className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-3 text-base font-semibold text-white"
        >
          ＋ 建一个空间
        </button>
        <button
          type="button"
          onClick={() => { setShowJoin((v) => !v); setShowCreate(false); setFormError(""); }}
          className="rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--surface)] px-4 py-3 text-base font-semibold text-[var(--accent)]"
        >
          用邀请码加入
        </button>
      </div>

      {showCreate && (
        <form
          className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          onSubmit={(e) => { e.preventDefault(); submitCreate(); }}
        >
          <h2 className="font-display text-lg font-bold">新建共享空间</h2>
          <label htmlFor="space-name" className="mt-3 block text-sm font-medium">空间名称</label>
          <input
            id="space-name"
            {...FIELDS.createSpace.name}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="比如：我家餐桌 / 302 宿舍 / 公司午餐组"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
          />
          <label htmlFor="space-desc" className="mt-3 block text-sm font-medium">一句话介绍（可选）</label>
          <input
            id="space-desc"
            {...FIELDS.createSpace.description}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="比如：忌辛辣，爱吃面"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
          />
          {formError && <p role="alert" className="mt-3 text-sm text-[var(--accent)]">{formError}</p>}
          <button type="submit" disabled={create.isPending} className="mt-4 w-full rounded-lg bg-[var(--accent)] px-4 py-2.5 font-semibold text-white disabled:opacity-60">
            {create.isPending ? "创建中…" : "创建并进入"}
          </button>
        </form>
      )}

      {showJoin && (
        <form
          className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          onSubmit={(e) => { e.preventDefault(); submitJoin(); }}
        >
          <h2 className="font-display text-lg font-bold">输入邀请码加入</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">邀请码在空间成员页里，6 位字母数字，让已加入的朋友发给你。</p>
          <label htmlFor="join-code" className="mt-3 block text-sm font-medium">邀请码</label>
          <input
            id="join-code"
            {...FIELDS.joinSpace.inviteCode}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="比如：K7M2PX"
            autoCapitalize="characters"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base uppercase tracking-widest outline-none focus:border-[var(--accent)]"
          />
          {formError && <p role="alert" className="mt-3 text-sm text-[var(--accent)]">{formError}</p>}
          <button type="submit" disabled={join.isPending} className="mt-4 w-full rounded-lg bg-[var(--accent)] px-4 py-2.5 font-semibold text-white disabled:opacity-60">
            {join.isPending ? "加入中…" : "加入空间"}
          </button>
        </form>
      )}

      <section aria-label="我的空间" className="mt-8">
        <h2 className="font-display text-xl font-bold">我的空间</h2>
        {spaces.isPending && <p className="mt-3 text-sm text-[var(--dim)]">正在加载…</p>}
        {spaces.error && (
          <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm">加载失败：{spaces.error.message}</p>
            <button type="button" onClick={() => void spaces.refetch()} className="mt-2 rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-medium">重试</button>
          </div>
        )}
        {spaces.data && spaces.data.spaces.length === 0 && (
          <div className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center">
            <p className="font-display text-lg font-bold">还没有空间</p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              点上面的「建一个空间」，把家人或室友拉进来，一起往菜单里加菜。第一道菜，就从今晚最想吃的开始。
            </p>
          </div>
        )}
        <ul className="mt-3 space-y-3">
          {(spaces.data?.spaces ?? []).map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onOpen(s.id)}
                className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left"
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-display text-lg font-bold">{s.name}</span>
                  <span className="shrink-0 text-xs text-[var(--dim)]">邀请码 {s.inviteCode}</span>
                </span>
                {s.description && <span className="mt-1 block text-sm text-[var(--dim)]">{s.description}</span>}
                <span className="mt-2 block text-sm text-[var(--dim)]">
                  {s.memberCount} 位成员 · {s.dishCount} 道菜 · {s.createdBy} 创建
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}

/* -------------------------------- Space ---------------------------------- */

type Tab = "menu" | "reminders" | "history" | "members";

function SpaceView({
  spaceId,
  me,
  onMeChange,
  onBack,
}: {
  spaceId: number;
  me: string;
  onMeChange: (n: string) => void;
  onBack: () => void;
}) {
  const detail = useQuery({
    queryKey: ["space", spaceId],
    queryFn: () => api.getSpace({ spaceId }),
  });
  const [tab, setTab] = useState<Tab>("menu");

  if (detail.isPending) {
    return <main className="mx-auto max-w-2xl px-4 pt-16 text-center text-[var(--dim)]">正在打开空间…</main>;
  }
  if (detail.error || !detail.data) {
    return (
      <main className="mx-auto max-w-2xl px-4 pt-16 text-center">
        <p className="font-display text-xl font-bold">这个空间打不开了</p>
        <p className="mt-2 text-sm text-[var(--dim)]">{detail.error?.message ?? "空间可能已被删除。"}</p>
        <button type="button" onClick={onBack} className="mt-4 rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-white">回到空间列表</button>
      </main>
    );
  }

  const data = detail.data;
  const dueReminders = data.reminders.filter(isDueSoon);
  const iAmMember = me.trim() !== "" && data.members.some((m) => m.name === me.trim());

  return (
    <main className="mx-auto w-full max-w-3xl px-4 pb-20">
      <div className="flex items-center gap-3 pt-5">
        <button type="button" onClick={onBack} aria-label="返回空间列表" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium">
          ← 全部空间
        </button>
        <span className="text-sm text-[var(--dim)]">邀请码 <strong className="tracking-widest text-[var(--text)]">{data.space.inviteCode}</strong></span>
      </div>

      <header className="mt-4">
        <h1 className="font-display text-3xl font-black leading-tight">{data.space.name}</h1>
        {data.space.description && <p className="mt-1 text-base text-[var(--dim)]">{data.space.description}</p>}
        <p className="mt-1 text-sm text-[var(--dim)]">{data.members.length} 位成员 · {data.dishes.length} 道菜</p>
      </header>

      {dueReminders.length > 0 && (
        <div role="status" className="mt-4 rounded-[var(--radius)] border border-[var(--amber)] bg-[var(--amber-soft)] p-4">
          <p className="font-semibold">到饭点了</p>
          {dueReminders.map((r) => (
            <p key={r.id} className="mt-1 text-sm">
              {r.time}「{r.label}」— {r.note || "打开菜单，选这顿吃什么吧。"}
            </p>
          ))}
        </div>
      )}

      {!iAmMember && (
        <JoinBanner spaceId={spaceId} me={me} onMeChange={onMeChange} memberNames={data.members.map((m) => m.name)} />
      )}

      <Picker spaceId={spaceId} dishes={data.dishes} me={me} />

      <nav aria-label="空间分页" className="mt-6 grid grid-cols-4 gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1">
        {(
          [
            ["menu", `菜单 (${data.dishes.length})`],
            ["reminders", `提醒 (${data.reminders.length})`],
            ["history", "抽选记录"],
            ["members", `成员 (${data.members.length})`],
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            aria-pressed={tab === key}
            className={`rounded-lg px-2 py-2 text-sm font-medium ${tab === key ? "bg-[var(--accent)] text-white" : "text-[var(--dim)]"}`}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "menu" && <MenuTab spaceId={spaceId} data={data} me={me} />}
      {tab === "reminders" && <RemindersTab spaceId={spaceId} reminders={data.reminders} />}
      {tab === "history" && <HistoryTab picks={data.picks} />}
      {tab === "members" && (
        <MembersTab spaceId={spaceId} data={data} me={me} onMeChange={onMeChange} onDeleted={onBack} />
      )}
    </main>
  );
}

function JoinBanner({
  spaceId,
  me,
  onMeChange,
  memberNames,
}: {
  spaceId: number;
  me: string;
  onMeChange: (n: string) => void;
  memberNames: string[];
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(me);
  const [error, setError] = useState("");
  const add = useMutation({
    mutationFn: async () => await api.addMember({ spaceId, name: name.trim() }),
    onSuccess: () => {
      onMeChange(name.trim());
      void queryClient.invalidateQueries({ queryKey: ["space", spaceId] });
      void queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
    onError: (e) => setError(e.message),
  });
  return (
    <section aria-label="加入这个空间" className="mt-4 rounded-[var(--radius)] border border-[var(--basil)] bg-[var(--basil-soft)] p-4">
      <p className="font-semibold">你还没在这个空间的成员名单里</p>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {memberNames.length > 0 ? `现有成员：${memberNames.join("、")}。` : ""}填上你的名字加入后，就能加菜和投票了。
      </p>
      <div className="mt-3 flex gap-2">
        <label htmlFor="join-name" className="sr-only">你的名字</label>
        <input
          id="join-name"
          {...FIELDS.addMember.name}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="你的名字"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base outline-none focus:border-[var(--basil)]"
        />
        <button
          type="button"
          disabled={add.isPending || !name.trim()}
          onClick={() => { setError(""); add.mutate(); }}
          className="shrink-0 rounded-lg bg-[var(--basil)] px-4 py-2 font-semibold text-white disabled:opacity-60"
        >
          加入
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-[var(--accent)]">{error}</p>}
    </section>
  );
}

/* -------------------------------- Picker --------------------------------- */

function Picker({ spaceId, dishes, me }: { spaceId: number; dishes: Dish[]; me: string }) {
  const queryClient = useQueryClient();
  const [meal, setMeal] = useState(() => {
    const h = new Date().getHours();
    if (h < 10) return "早餐";
    if (h < 15) return "午餐";
    if (h < 21) return "晚餐";
    return "夜宵";
  });
  const [category, setCategory] = useState("");
  const [spinning, setSpinning] = useState(false);
  const [spinName, setSpinName] = useState("");
  const [result, setResult] = useState<Dish | null>(null);
  const [message, setMessage] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const categories = useMemo(() => [...new Set(dishes.map((d) => d.category))], [dishes]);

  const pick = useMutation({
    mutationFn: async () =>
      await api.pickDish({ spaceId, category, meal, pickedBy: me.trim() }),
    onError: (e) => {
      setSpinning(false);
      if (timer.current) clearInterval(timer.current);
      setMessage(e.message);
    },
  });

  const spin = () => {
    if (dishes.length === 0) {
      setMessage("菜单还是空的，先在下面添加几道菜再来选。");
      setResult(null);
      return;
    }
    setResult(null);
    setMessage("");
    setSpinning(true);
    const pool = category ? dishes.filter((d) => d.category === category) : dishes;
    const names = (pool.length > 0 ? pool : dishes).map((d) => d.name);
    let tick = 0;
    timer.current = setInterval(() => {
      tick += 1;
      setSpinName(names[Math.floor(Math.random() * names.length)] ?? "");
      if (tick > 14) {
        if (timer.current) clearInterval(timer.current);
        pick.mutate(undefined, {
          onSuccess: (res) => {
            setSpinning(false);
            setResult(res.dish);
            setMessage(res.message);
            void queryClient.invalidateQueries({ queryKey: ["space", spaceId] });
          },
        });
      }
    }, 80);
  };

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  return (
    <section aria-label="帮我选这顿" className="mt-5 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      {result?.imageUrl ? (
        <img src={result.imageUrl} alt={`${result.name}的照片`} className="h-52 w-full object-cover sm:h-64" />
      ) : spinning ? (
        <div className="flex h-40 items-center justify-center bg-[var(--accent-soft)] px-4">
          <p className="font-display text-center text-3xl font-black text-[var(--accent)]">{spinName || "…"}</p>
        </div>
      ) : result ? (
        <div className="flex h-40 flex-col items-center justify-center bg-[var(--accent-soft)] px-4 text-center">
          <p className="text-sm font-medium text-[var(--accent)]">就它了</p>
          <p className="font-display mt-1 text-4xl font-black">{result.name}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{result.category} · {result.addedBy} 添加</p>
        </div>
      ) : null}

      <div className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="pick-meal" className="text-sm font-medium">这一顿是</label>
          <select
            id="pick-meal"
            value={meal}
            onChange={(e) => setMeal(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-sm"
          >
            {MEALS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <label htmlFor="pick-category" className="text-sm font-medium">范围</label>
          <select
            id="pick-category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-sm"
          >
            <option value="">全部菜品</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <button
          type="button"
          onClick={spin}
          disabled={spinning}
          className="mt-4 w-full rounded-xl bg-[var(--accent)] px-4 py-4 text-lg font-bold text-white disabled:opacity-60"
        >
          {spinning ? "正在翻菜单…" : result ? "不满意，再选一次" : "帮我选这顿"}
        </button>
        {message && !result && <p role="status" className="mt-3 text-center text-sm text-[var(--dim)]">{message}</p>}
        {result && (
          <p role="status" className="mt-3 text-center text-sm text-[var(--dim)]">
            {message} 已记入抽选记录。成员投过票的菜会被稍微优先选中。
          </p>
        )}
      </div>
    </section>
  );
}

/* -------------------------------- Menu tab ------------------------------- */

type ImageInput = { dataBase64: string; mimeType: string; preview: string };

async function readImage(file: File): Promise<ImageInput> {
  const { dataBase64, mimeType } = await fileToBase64(file);
  return { dataBase64, mimeType, preview: URL.createObjectURL(file) };
}

function MenuTab({ spaceId, data, me }: { spaceId: number; data: SpaceDetail; me: string }) {
  const [filter, setFilter] = useState("");
  const [onlyPhotos, setOnlyPhotos] = useState(false);
  const [showAdd, setShowAdd] = useState(data.dishes.length === 0);
  const categories = useMemo(() => [...new Set(data.dishes.map((d) => d.category))], [data.dishes]);
  const visible = data.dishes.filter(
    (d) => (!filter || d.category === filter) && (!onlyPhotos || d.hasImage),
  );

  return (
    <section aria-label="共享菜单" className="mt-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">共享菜单</h2>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="rounded-lg bg-[var(--basil)] px-3 py-2 text-sm font-semibold text-white"
        >
          {showAdd ? "收起" : "＋ 添加菜品"}
        </button>
      </div>

      {showAdd && (
        <DishForm
          spaceId={spaceId}
          me={me}
          memberNames={data.members.map((m) => m.name)}
          onDone={() => setShowAdd(false)}
        />
      )}

      {data.dishes.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFilter("")}
            aria-pressed={filter === ""}
            className={`rounded-full border px-3 py-1.5 text-sm ${filter === "" ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}
          >
            全部
          </button>
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setFilter(c)}
              aria-pressed={filter === c}
              className={`rounded-full border px-3 py-1.5 text-sm ${filter === c ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}
            >
              {c}
            </button>
          ))}
          <label className="ml-1 flex items-center gap-1.5 text-sm text-[var(--dim)]">
            <input type="checkbox" checked={onlyPhotos} onChange={(e) => setOnlyPhotos(e.target.checked)} className="h-4 w-4" />
            只看有照片的
          </label>
        </div>
      )}

      {data.dishes.length === 0 && !showAdd && (
        <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="font-display text-lg font-bold">菜单还是空的</p>
          <p className="mt-2 text-sm text-[var(--dim)]">点「添加菜品」，写上菜名，再拍一张这道菜的真实照片传上来。</p>
        </div>
      )}
      {data.dishes.length > 0 && visible.length === 0 && (
        <p className="mt-4 text-sm text-[var(--dim)]">这个筛选下没有菜，换个分类看看。</p>
      )}

      <ul className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {visible.map((d) => (
          <DishCard key={d.id} spaceId={spaceId} dish={d} me={me} />
        ))}
      </ul>
    </section>
  );
}

function DishCard({ spaceId, dish, me }: { spaceId: number; dish: Dish; me: string }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const voted = me.trim() !== "" && dish.votedBy.includes(me.trim());

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["space", spaceId] });
    void queryClient.invalidateQueries({ queryKey: ["spaces"] });
  };

  const vote = useMutation({
    mutationFn: async () => await api.toggleVote({ dishId: dish.id, memberName: me.trim() }),
    onSuccess: invalidate,
    onError: (e) => setError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => await api.deleteDish({ dishId: dish.id }),
    onSuccess: invalidate,
    onError: (e) => setError(e.message),
  });

  if (editing) {
    return (
      <li>
        <DishForm
          spaceId={spaceId}
          me={me}
          memberNames={[]}
          dish={dish}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      {dish.imageUrl ? (
        <img src={dish.imageUrl} alt={`${dish.name}的照片，由${dish.addedBy}上传`} className="h-44 w-full object-cover" />
      ) : (
        <div className="flex h-28 items-center justify-center bg-[var(--amber-soft)]">
          <span className="font-display text-4xl font-black text-[var(--amber)]">{dish.name.slice(0, 1)}</span>
          <span className="ml-2 text-sm text-[var(--dim)]">还没有照片</span>
        </div>
      )}
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-display text-lg font-bold leading-snug">{dish.name}</h3>
          <span className="shrink-0 rounded-full bg-[var(--basil-soft)] px-2 py-0.5 text-xs font-medium text-[var(--basil)]">{dish.category}</span>
        </div>
        {dish.description && <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{dish.description}</p>}
        {dish.tags && (
          <p className="mt-1.5 flex flex-wrap gap-1.5">
            {dish.tags.split(/[,，、]/).map((t) => t.trim()).filter(Boolean).map((t) => (
              <span key={t} className="rounded-full border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--dim)]">{t}</span>
            ))}
          </p>
        )}
        <p className="mt-2 text-xs text-[var(--dim)]">{dish.addedBy} 上传 · {formatTime(dish.createdAt)}</p>

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!me.trim()) { setError("先在空间里填上你的名字（或加入成员名单），才能投票。"); return; }
              setError("");
              vote.mutate();
            }}
            aria-pressed={voted}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${voted ? "bg-[var(--accent)] text-white" : "border border-[var(--accent)] text-[var(--accent)]"}`}
          >
            {voted ? "♥ 已想吃" : "♡ 想吃"} · {dish.voteCount}
          </button>
          <button type="button" onClick={() => setEditing(true)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-medium">
            编辑
          </button>
          {confirmDelete ? (
            <button
              type="button"
              disabled={del.isPending}
              onClick={() => del.mutate()}
              className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              确认删除
            </button>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="rounded-lg px-2 py-2 text-sm text-[var(--dim)]">
              删除
            </button>
          )}
        </div>
        {dish.votedBy.length > 0 && (
          <p className="mt-2 text-xs text-[var(--dim)]">想吃的人：{dish.votedBy.join("、")}</p>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-[var(--accent)]">{error}</p>}
      </div>
    </li>
  );
}

function DishForm({
  spaceId,
  me,
  memberNames,
  dish,
  onDone,
}: {
  spaceId: number;
  me: string;
  memberNames: string[];
  dish?: Dish;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(dish?.name ?? "");
  const [category, setCategory] = useState(dish?.category ?? "家常菜");
  const [customCategory, setCustomCategory] = useState("");
  const [description, setDescription] = useState(dish?.description ?? "");
  const [tags, setTags] = useState(dish?.tags ?? "");
  const [addedBy, setAddedBy] = useState(me || memberNames[0] || "");
  const [image, setImage] = useState<ImageInput | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["space", spaceId] });
    void queryClient.invalidateQueries({ queryKey: ["spaces"] });
  };

  const add = useMutation({
    mutationFn: async () =>
      await api.addDish({
        spaceId,
        name: name.trim(),
        category: (customCategory.trim() || category).trim(),
        description: description.trim(),
        tags: tags.trim(),
        addedBy: addedBy.trim(),
        image: image ? { dataBase64: image.dataBase64, mimeType: image.mimeType } : null,
      }),
    onSuccess: () => { invalidate(); onDone(); },
    onError: (e) => setError(e.message),
  });

  const update = useMutation({
    mutationFn: async () => {
      if (!dish) throw new Error("缺少要编辑的菜品");
      return await api.updateDish({
        dishId: dish.id,
        name: name.trim(),
        category: (customCategory.trim() || category).trim(),
        description: description.trim(),
        tags: tags.trim(),
        removeImage,
        image: image ? { dataBase64: image.dataBase64, mimeType: image.mimeType } : null,
      });
    },
    onSuccess: () => { invalidate(); onDone(); },
    onError: (e) => setError(e.message),
  });

  const submit = () => {
    if (!name.trim()) return setError("请填写菜名。");
    if (!dish && !addedBy.trim()) return setError("请选择或填写上传人（先在首页填你的名字）。");
    setError("");
    if (dish) update.mutate();
    else add.mutate();
  };

  const busy = add.isPending || update.isPending;

  return (
    <form
      className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
      onSubmit={(e) => { e.preventDefault(); submit(); }}
    >
      <h3 className="font-display text-lg font-bold">{dish ? `编辑「${dish.name}」` : "添加一道菜"}</h3>

      <label htmlFor={`dish-name-${dish?.id ?? "new"}`} className="mt-3 block text-sm font-medium">菜名</label>
      <input
        id={`dish-name-${dish?.id ?? "new"}`}
        {...FIELDS.addDish.name}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="比如：番茄炒蛋"
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
      />

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`dish-cat-${dish?.id ?? "new"}`} className="block text-sm font-medium">分类</label>
          <select
            id={`dish-cat-${dish?.id ?? "new"}`}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-base"
          >
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            {dish && !CATEGORIES.includes(dish.category) && <option value={dish.category}>{dish.category}</option>}
          </select>
        </div>
        <div>
          <label htmlFor={`dish-cat-custom-${dish?.id ?? "new"}`} className="block text-sm font-medium">或自定义分类</label>
          <input
            id={`dish-cat-custom-${dish?.id ?? "new"}`}
            {...FIELDS.addDish.category}
            value={customCategory}
            onChange={(e) => setCustomCategory(e.target.value)}
            placeholder="留空用左边"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      <label htmlFor={`dish-desc-${dish?.id ?? "new"}`} className="mt-3 block text-sm font-medium">做法 / 备注（可选）</label>
      <textarea
        id={`dish-desc-${dish?.id ?? "new"}`}
        {...FIELDS.addDish.description}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="比如：少放糖，番茄要炒出汁；或哪家店的外卖链接说明"
        rows={2}
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
      />

      <label htmlFor={`dish-tags-${dish?.id ?? "new"}`} className="mt-3 block text-sm font-medium">标签（可选，逗号分隔）</label>
      <input
        id={`dish-tags-${dish?.id ?? "new"}`}
        {...FIELDS.addDish.tags}
        value={tags}
        onChange={(e) => setTags(e.target.value)}
        placeholder="比如：下饭，快手，不辣"
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
      />

      {!dish && (
        <>
          <label htmlFor="dish-by" className="mt-3 block text-sm font-medium">上传人</label>
          {memberNames.length > 0 ? (
            <select
              id="dish-by"
              value={addedBy}
              onChange={(e) => setAddedBy(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-base"
            >
              {memberNames.map((n) => <option key={n} value={n}>{n}</option>)}
              {me && !memberNames.includes(me) && <option value={me}>{me}</option>}
            </select>
          ) : (
            <input
              id="dish-by"
              {...FIELDS.addDish.addedBy}
              value={addedBy}
              onChange={(e) => setAddedBy(e.target.value)}
              placeholder="你的名字"
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
            />
          )}
        </>
      )}

      <div className="mt-4">
        <span className="text-sm font-medium">菜品照片（真实照片，可选）</span>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="rounded-lg border border-[var(--basil)] px-3 py-2 text-sm font-semibold text-[var(--basil)]"
          >
            {image || (dish?.hasImage && !removeImage) ? "换一张照片" : "上传照片"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            aria-label="选择菜品照片"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              readImage(file)
                .then((img) => { setImage(img); setRemoveImage(false); setError(""); })
                .catch(() => setError("这张图片读不出来，换一张试试。"));
              e.target.value = "";
            }}
          />
          {dish?.hasImage && !removeImage && !image && (
            <button type="button" onClick={() => setRemoveImage(true)} className="text-sm text-[var(--dim)]">去掉现有照片</button>
          )}
          {removeImage && <span className="text-sm text-[var(--accent)]">保存后将去掉照片</span>}
        </div>
        {image ? (
          <img src={image.preview} alt="待上传的菜品照片预览" className="mt-3 h-40 w-full rounded-lg object-cover" />
        ) : dish?.imageUrl && !removeImage ? (
          <img src={dish.imageUrl} alt={`${dish.name}现在的照片`} className="mt-3 h-40 w-full rounded-lg object-cover" />
        ) : (
          <p className="mt-2 text-sm text-[var(--dim)]">拍一张这道菜真实的样子传上来，大家选菜时一眼就知道是什么。</p>
        )}
      </div>

      {error && <p role="alert" className="mt-3 text-sm text-[var(--accent)]">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button type="submit" disabled={busy} className="flex-1 rounded-lg bg-[var(--accent)] px-4 py-2.5 font-semibold text-white disabled:opacity-60">
          {busy ? "保存中…" : dish ? "保存修改" : "加到菜单"}
        </button>
        <button type="button" onClick={onDone} className="rounded-lg border border-[var(--border)] px-4 py-2.5 font-medium">
          取消
        </button>
      </div>
    </form>
  );
}

/* ------------------------------ Reminders -------------------------------- */

function RemindersTab({ spaceId, reminders }: { spaceId: number; reminders: Reminder[] }) {
  const queryClient = useQueryClient();
  const [, setNowTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNowTick((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, []);

  const [showAdd, setShowAdd] = useState(false);
  const [label, setLabel] = useState("");
  const [meal, setMeal] = useState("晚餐");
  const [time, setTime] = useState("17:30");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 0]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["space", spaceId] });

  const add = useMutation({
    mutationFn: async () =>
      await api.addReminder({ spaceId, label: label.trim(), meal, time, days, note: note.trim() }),
    onSuccess: () => {
      invalidate();
      setShowAdd(false);
      setLabel("");
      setNote("");
      setError("");
    },
    onError: (e) => setError(e.message),
  });
  const toggle = useMutation({
    mutationFn: async (r: Reminder) => await api.setReminderEnabled({ reminderId: r.id, enabled: !r.enabled }),
    onSuccess: invalidate,
    onError: (e) => setError(e.message),
  });
  const del = useMutation({
    mutationFn: async (id: number) => await api.deleteReminder({ reminderId: id }),
    onSuccess: invalidate,
    onError: (e) => setError(e.message),
  });

  const submit = () => {
    if (!label.trim()) return setError("给提醒起个名字，比如「晚饭决策时间」。");
    if (!/^\d{2}:\d{2}$/.test(time)) return setError("请选择提醒时间。");
    if (days.length === 0) return setError("至少选择一天重复。");
    setError("");
    add.mutate();
  };

  return (
    <section aria-label="定时提醒" className="mt-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">定时提醒</h2>
        <button type="button" onClick={() => setShowAdd((v) => !v)} className="rounded-lg bg-[var(--basil)] px-3 py-2 text-sm font-semibold text-white">
          {showAdd ? "收起" : "＋ 新建提醒"}
        </button>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">自己定时间：几点提醒、哪几天重复、提醒哪一顿。打开这个页面时，到点的提醒会出现在空间顶部。</p>

      {showAdd && (
        <form
          className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
          onSubmit={(e) => { e.preventDefault(); submit(); }}
        >
          <label htmlFor="rem-label" className="block text-sm font-medium">提醒名称</label>
          <input
            id="rem-label"
            {...FIELDS.addReminder.label}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="比如：晚饭决策时间"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
          />
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="rem-meal" className="block text-sm font-medium">哪一顿</label>
              <select id="rem-meal" value={meal} onChange={(e) => setMeal(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-base">
                {MEALS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="rem-time" className="block text-sm font-medium">提醒时间</label>
              <input
                id="rem-time"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>
          <fieldset className="mt-3">
            <legend className="text-sm font-medium">重复星期</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {WEEKDAYS.map((w) => {
                const on = days.includes(w.value);
                return (
                  <button
                    key={w.value}
                    type="button"
                    aria-pressed={on}
                    aria-label={`星期${w.label}`}
                    onClick={() => setDays((prev) => (on ? prev.filter((d) => d !== w.value) : [...prev, w.value]))}
                    className={`h-10 w-10 rounded-full border text-sm font-semibold ${on ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border)] bg-[var(--bg)] text-[var(--dim)]"}`}
                  >
                    {w.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setDays([1, 2, 3, 4, 5, 6, 0])}
                className="rounded-full border border-[var(--border)] px-3 text-sm text-[var(--dim)]"
              >
                每天
              </button>
              <button
                type="button"
                onClick={() => setDays([1, 2, 3, 4, 5])}
                className="rounded-full border border-[var(--border)] px-3 text-sm text-[var(--dim)]"
              >
                工作日
              </button>
            </div>
          </fieldset>
          <label htmlFor="rem-note" className="mt-3 block text-sm font-medium">提醒内容（可选）</label>
          <input
            id="rem-note"
            {...FIELDS.addReminder.note}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="比如：先看冰箱里还剩什么菜"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
          />
          {error && <p role="alert" className="mt-3 text-sm text-[var(--accent)]">{error}</p>}
          <button type="submit" disabled={add.isPending} className="mt-4 w-full rounded-lg bg-[var(--accent)] px-4 py-2.5 font-semibold text-white disabled:opacity-60">
            {add.isPending ? "保存中…" : "保存提醒"}
          </button>
        </form>
      )}

      {reminders.length === 0 && !showAdd && (
        <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="font-display text-lg font-bold">还没有提醒</p>
          <p className="mt-2 text-sm text-[var(--dim)]">比如每天 11:20 提醒选午餐、17:30 提醒选晚餐，饭点前留出买菜和做饭的时间。</p>
        </div>
      )}
      {error && !showAdd && <p role="alert" className="mt-3 text-sm text-[var(--accent)]">{error}</p>}

      <ul className="mt-4 space-y-3">
        {reminders.map((r) => {
          const next = nextOccurrence(r);
          const due = isDueSoon(r);
          return (
            <li key={r.id} className={`rounded-[var(--radius)] border bg-[var(--surface)] p-4 ${due ? "border-[var(--amber)]" : "border-[var(--border)]"}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-display text-lg font-bold">
                    {r.time} <span className="ml-1 text-base">{r.label}</span>
                  </p>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    {r.meal} · {r.days.length === 7 ? "每天" : `每周${r.days.map((d) => "日一二三四五六"[d]).join("、")}`}
                  </p>
                  {r.note && <p className="mt-1 text-sm text-[var(--dim)]">{r.note}</p>}
                  <p className={`mt-1 text-sm font-medium ${due ? "text-[var(--amber)]" : "text-[var(--basil)]"}`}>
                    {due ? "就是现在，选这顿吧" : formatNext(next)}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.enabled}
                    aria-label={`${r.enabled ? "关闭" : "开启"}提醒「${r.label}」`}
                    onClick={() => toggle.mutate(r)}
                    className={`relative h-7 w-12 rounded-full ${r.enabled ? "bg-[var(--basil)]" : "bg-[var(--border)]"}`}
                  >
                    <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow ${r.enabled ? "left-[1.375rem]" : "left-0.5"}`} />
                  </button>
                  <button type="button" onClick={() => del.mutate(r.id)} className="text-sm text-[var(--dim)]">删除</button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ------------------------------- History --------------------------------- */

function HistoryTab({ picks }: { picks: SpaceDetail["picks"] }) {
  return (
    <section aria-label="抽选记录" className="mt-6">
      <h2 className="font-display text-xl font-bold">抽选记录</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">每次「帮我选这顿」的结果都会记在这里，省得第二天又纠结昨天吃了啥。</p>
      {picks.length === 0 ? (
        <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-sm text-[var(--dim)]">还没有抽选过。回到菜单上方，点一次「帮我选这顿」。</p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {picks.map((p) => (
            <li key={p.id} className="flex items-baseline justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
              <span className="font-display text-base font-bold">{p.dishName}</span>
              <span className="shrink-0 text-sm text-[var(--dim)]">
                {p.meal ? `${p.meal} · ` : ""}{p.pickedBy ? `${p.pickedBy} 选的 · ` : ""}{formatTime(p.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------- Members --------------------------------- */

function MembersTab({
  spaceId,
  data,
  me,
  onMeChange,
  onDeleted,
}: {
  spaceId: number;
  data: SpaceDetail;
  me: string;
  onMeChange: (n: string) => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [confirmDeleteSpace, setConfirmDeleteSpace] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["space", spaceId] });
    void queryClient.invalidateQueries({ queryKey: ["spaces"] });
  };

  const add = useMutation({
    mutationFn: async () => await api.addMember({ spaceId, name: name.trim() }),
    onSuccess: () => { invalidate(); setName(""); setError(""); },
    onError: (e) => setError(e.message),
  });
  const remove = useMutation({
    mutationFn: async (id: number) => await api.removeMember({ memberId: id }),
    onSuccess: invalidate,
    onError: (e) => setError(e.message),
  });
  const delSpace = useMutation({
    mutationFn: async () => await api.deleteSpace({ spaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["spaces"] });
      onDeleted();
    },
    onError: (e) => setError(e.message),
  });

  return (
    <section aria-label="成员与分享" className="mt-6">
      <h2 className="font-display text-xl font-bold">成员与分享</h2>

      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm font-medium">把邀请码发给家人 / 室友 / 同事</p>
        <p className="mt-1 text-sm text-[var(--dim)]">对方打开这个应用，在首页点「用邀请码加入」，填码和自己的名字，就能一起看菜单、加菜、投票。</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="font-display rounded-lg bg-[var(--accent-soft)] px-4 py-2 text-2xl font-black tracking-[0.3em] text-[var(--accent)]">
            {data.space.inviteCode}
          </span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(data.space.inviteCode).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
            className="rounded-lg border border-[var(--accent)] px-3 py-2 text-sm font-semibold text-[var(--accent)]"
          >
            {copied ? "已复制" : "复制邀请码"}
          </button>
        </div>
      </div>

      <ul className="mt-4 space-y-2">
        {data.members.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <span className="flex items-center gap-3">
              <span className="font-display flex h-9 w-9 items-center justify-center rounded-full bg-[var(--basil-soft)] text-base font-bold text-[var(--basil)]">
                {m.name.slice(0, 1)}
              </span>
              <span className="font-medium">
                {m.name}
                {m.name === data.space.createdBy && <span className="ml-2 text-xs text-[var(--dim)]">创建者</span>}
                {me.trim() === m.name && <span className="ml-2 text-xs font-semibold text-[var(--accent)]">（我）</span>}
              </span>
            </span>
            <span className="flex items-center gap-2">
              {me.trim() !== m.name && (
                <button type="button" onClick={() => onMeChange(m.name)} className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-sm">
                  这是我
                </button>
              )}
              <button type="button" onClick={() => remove.mutate(m.id)} className="px-2 py-1.5 text-sm text-[var(--dim)]">
                移除
              </button>
            </span>
          </li>
        ))}
      </ul>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError("请填写成员名字。");
          setError("");
          add.mutate();
        }}
      >
        <label htmlFor="member-name" className="sr-only">新成员名字</label>
        <input
          id="member-name"
          {...FIELDS.addMember.name}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="直接添加一位成员的名字"
          className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
        />
        <button type="submit" disabled={add.isPending} className="shrink-0 rounded-lg bg-[var(--basil)] px-4 py-2 font-semibold text-white disabled:opacity-60">
          添加
        </button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-[var(--accent)]">{error}</p>}

      <div className="mt-10 border-t border-[var(--border)] pt-5">
        <p className="text-sm font-medium">删除这个空间</p>
        <p className="mt-1 text-sm text-[var(--dim)]">菜单、照片、提醒和记录会一起删掉，删了就找不回来。</p>
        {confirmDeleteSpace ? (
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={delSpace.isPending} onClick={() => delSpace.mutate()} className="rounded-lg bg-[var(--accent)] px-4 py-2 font-semibold text-white disabled:opacity-60">
              确认删除整个空间
            </button>
            <button type="button" onClick={() => setConfirmDeleteSpace(false)} className="rounded-lg border border-[var(--border)] px-4 py-2 font-medium">
              取消
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDeleteSpace(true)} className="mt-3 rounded-lg border border-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent)]">
            删除空间…
          </button>
        )}
      </div>
    </section>
  );
}
