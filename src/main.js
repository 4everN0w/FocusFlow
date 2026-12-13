
import { createClient } from "@supabase/supabase-js";
import "../floating.js";
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  WEB_REDIRECT_URL
} from "./config.js";
import "./style.css";

const $ = (s) => document.querySelector(s);

const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "implicit"
    }
  }
);

// 保留旧数据存储名称，避免原有任务丢失
const STORE = "focusflow-v2-tasks";
const PENDING_STORE = "focusflow-v2-pending";

let user = null;
let tasks = [];
let filter = "all";
let channel = null;
let activeUserId;
let syncPromise = null;

const localRead = () => {
  try {
    return JSON.parse(localStorage.getItem(STORE) || "[]");
  } catch {
    return [];
  }
};

const pendingRead = () => {
  try {
    return new Set(
      JSON.parse(localStorage.getItem(PENDING_STORE) || "[]")
    );
  } catch {
    return new Set();
  }
};

let pendingIds = pendingRead();

const localWrite = () => {
  localStorage.setItem(STORE, JSON.stringify(tasks));
  localStorage.setItem(
    PENDING_STORE,
    JSON.stringify([...pendingIds])
  );
};

const today = new Date().toLocaleDateString("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long"
});

$("#today").textContent = today;

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);

function render() {
  const activeTasks = tasks.filter((t) => !t.deleted_at);

  const shown = activeTasks.filter((t) =>
    filter === "all" ||
    (filter === "done" ? t.completed : !t.completed)
  );

  $("#count").textContent =
    `${activeTasks.filter((t) => !t.completed).length} 未完成`;

  $("#tasks").innerHTML = shown.map((t) => `
    <li class="task ${t.completed ? "done" : ""}"
        data-id="${esc(t.id)}">
      <button class="check" aria-label="切换完成状态">
        ${t.completed ? "✓" : ""}
      </button>
      <span class="task-title">${esc(t.title)}</span>
      <span class="tag ${esc(t.priority || "medium")}">
        ${t.priority === "high" ? "重要" :
          t.priority === "low" ? "稍后" : "普通"}
      </span>
      <button class="delete" aria-label="删除任务">×</button>
    </li>
  `).join("");

  $("#empty").classList.toggle("hidden", shown.length > 0);
}

function setStatus(message) {
  $("#syncStatus").textContent = message;
}

function setAuthMessage(message) {
  $("#authMessage").textContent = message;
}

function timestamp(task) {
  return new Date(
    task.updated_at || task.created_at || 0
  ).getTime();
}

// 合并云端数据：保留尚未上传的本地修改
function mergeCloud(incoming) {
  const map = new Map(tasks.map((t) => [t.id, t]));
  const remoteIds = new Set();

  for (const remote of incoming) {
    remoteIds.add(remote.id);

    const local = map.get(remote.id);

    if (pendingIds.has(remote.id)) {
      continue;
    }

    if (!local || timestamp(remote) >= timestamp(local)) {
      map.set(remote.id, remote);
    } else {
      pendingIds.add(remote.id);
    }
  }

  // 本地存在、云端不存在的任务，加入待上传队列
  for (const local of map.values()) {
    if (!remoteIds.has(local.id) && !pendingIds.has(local.id)) {
      pendingIds.add(local.id);
    }
  }

  tasks = [...map.values()];
  localWrite();
  render();
}

// 只上传真正发生过变化的任务
async function pushPending() {
  if (!user || !navigator.onLine || pendingIds.size === 0) {
    return;
  }

  const currentUser = user;

  const changedTasks = tasks.filter(
    (t) => pendingIds.has(t.id)
  );

  if (!changedTasks.length) return;

  const payload = changedTasks.map((t) => ({
    id: t.id,
    owner_id: currentUser.id,
    title: t.title,
    completed: !!t.completed,
    due_date: t.due_date ||
      new Date().toISOString().slice(0, 10),
    priority: t.priority || "medium",
    category: t.category || "个人",
    created_at: t.created_at || new Date().toISOString(),
    updated_at: t.updated_at || new Date().toISOString(),
    deleted_at: t.deleted_at || null
  }));

  const { data, error } = await supabase
    .from("tasks")
    .upsert(payload, { onConflict: "id" })
    .select("*");

  if (user?.id !== currentUser.id) return;

  if (error) {
    setStatus("等待同步");
    setAuthMessage("云端写入失败：" + error.message);
    return;
  }

  // 上传期间如果任务又被修改，不清除它的新修改记录
  for (const sent of changedTasks) {
    const current = tasks.find((t) => t.id === sent.id);

    if (
      current &&
      current.updated_at === sent.updated_at
    ) {
      pendingIds.delete(sent.id);
    }
  }

  localWrite();

  if (data) {
    mergeCloud(data);
  }
}

// 从云端读取并同步
async function loadCloud() {
  if (!user || !navigator.onLine) return;

  if (syncPromise) return syncPromise;

  const currentUser = user;

  syncPromise = (async () => {
    const { data, error } = await supabase
      .from("tasks")
      .select("*")
      .eq("owner_id", currentUser.id);

    if (user?.id !== currentUser.id) return;

    if (error) {
      setStatus("同步暂不可用");
      setAuthMessage("云端读取失败：" + error.message);
      return;
    }

    mergeCloud(data || []);
    await pushPending();

    if (user?.id === currentUser.id) {
      setStatus(
        pendingIds.size ? "等待同步" : "云端已连接"
      );
    }
  })();

  try {
    await syncPromise;
  } finally {
    syncPromise = null;
  }
}

// 保存本地修改并加入待同步队列
function persist(taskId) {
  if (taskId) pendingIds.add(taskId);

  localWrite();
  render();

  if (user) {
    loadCloud();
  }
}

// 新增任务
$("#taskForm").addEventListener("submit", (e) => {
  e.preventDefault();

  const title = $("#taskTitle").value.trim();
  if (!title) return;

  const now = new Date().toISOString();

  const task = {
    id: crypto.randomUUID(),
    title,
    completed: false,
    priority: $("#priority").value,
    category: "个人",
    due_date: now.slice(0, 10),
    created_at: now,
    updated_at: now,
    deleted_at: null
  };

  tasks.unshift(task);
  $("#taskTitle").value = "";

  persist(task.id);
});

// 完成任务和删除任务
$("#tasks").addEventListener("click", (e) => {
  const li = e.target.closest("[data-id]");
  if (!li) return;

  const task = tasks.find((t) => t.id === li.dataset.id);
  if (!task || task.deleted_at) return;

  const now = new Date().toISOString();

  if (e.target.closest(".delete")) {
    // 使用删除标记，而不是直接删除记录
    // 这样其他设备才能收到删除信息
    task.deleted_at = now;
    task.updated_at = now;
  } else if (e.target.closest(".check")) {
    task.completed = !task.completed;
    task.updated_at = now;
  } else {
    return;
  }

  persist(task.id);
});

// 任务筛选
document.querySelectorAll(".filter").forEach((button) => {
  button.addEventListener("click", () => {
    filter = button.dataset.filter;

    document.querySelectorAll(".filter").forEach((item) => {
      item.classList.toggle("active", item === button);
    });

    render();
  });
});

// 邮箱登录
$("#login").addEventListener("click", async () => {
  const email = $("#email").value.trim();

  if (!email) {
    setAuthMessage("请先输入邮箱。");
    return;
  }

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: WEB_REDIRECT_URL
    }
  });

  setAuthMessage(
    error
      ? "发送失败：" + error.message
      : "登录链接已发送，请在此设备打开最新邮件中的链接。"
  );
});

// 退出登录
$("#logout").addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();

  if (error) {
    setAuthMessage("退出失败：" + error.message);
  }
});

// 处理登录状态，避免重复创建实时订阅
async function authChanged(session) {
  const nextUser = session?.user || null;
  const nextId = nextUser?.id || null;

  if (nextId === activeUserId) return;

  activeUserId = nextId;
  user = nextUser;

  if (channel) {
    await supabase.removeChannel(channel);
    channel = null;
  }

  $("#logout").classList.toggle("hidden", !user);
  $("#login").classList.toggle("hidden", !!user);
  $("#email").classList.toggle("hidden", !!user);

  if (!user) {
    setStatus("本地模式");
    setAuthMessage("尚未连接云端账号；任务暂存在本设备。");
    return;
  }

  setAuthMessage(`已登录：${user.email}。正在同步任务…`);

  await loadCloud();

  if (!user || user.id !== nextId) return;

  channel = supabase
    .channel("focusflow-tasks")
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "tasks",
        filter: `owner_id=eq.${nextId}`
      },
      async () => {
        if (user?.id !== nextId) return;

        const { data, error } = await supabase
          .from("tasks")
          .select("*")
          .eq("owner_id", nextId);

        if (!error && data && user?.id === nextId) {
          mergeCloud(data);
        }
      }
    )
    .subscribe();
}

supabase.auth.onAuthStateChange((_event, session) => {
  queueMicrotask(() => authChanged(session));
});

// 初始化
async function initializeFocusFlow() {
  tasks = localRead();
  render();

  const {
    data: { session }
  } = await supabase.auth.getSession();

  await authChanged(session);

  window.addEventListener("online", () => {
    if (user) loadCloud();
  });

  // 每分钟进行一次兜底同步
  setInterval(() => {
    if (user && navigator.onLine) {
      loadCloud();
    }
  }, 60000);

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("/sw.js")
        .catch(() => {});
    });
  }
}

initializeFocusFlow().catch((error) => {
  console.error("FocusFlow initialization failed:", error);
  setStatus("初始化失败");
  setAuthMessage("应用初始化失败，请刷新页面后重试。");
});
