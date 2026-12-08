import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, WEB_REDIRECT_URL } from "./config.js";
import "./style.css";

const $ = (s) => document.querySelector(s);
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" }
});
const STORE = "focusflow-v2-tasks";
let user = null, tasks = [], filter = "all", channel = null;
const localRead = () => { try { return JSON.parse(localStorage.getItem(STORE) || "[]"); } catch { return []; } };
const localWrite = () => localStorage.setItem(STORE, JSON.stringify(tasks));
const today = new Date().toLocaleDateString("zh-CN", {year:"numeric",month:"long",day:"numeric",weekday:"long"});
$("#today").textContent = today;
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function render() {
  const shown = tasks.filter(t => filter === "all" || (filter === "done" ? t.completed : !t.completed));
  $("#count").textContent = `${tasks.filter(t=>!t.completed).length} 未完成`;
  $("#tasks").innerHTML = shown.map(t => `<li class="task ${t.completed?"done":""}" data-id="${esc(t.id)}"><button class="check" aria-label="切换完成状态">${t.completed?"✓":""}</button><span class="task-title">${esc(t.title)}</span><span class="tag ${esc(t.priority)}">${t.priority==="high"?"重要":t.priority==="low"?"稍后":"普通"}</span><button class="delete" aria-label="删除任务">×</button></li>`).join("");
  $("#empty").classList.toggle("hidden", shown.length > 0);
}
function setStatus(text) { $("#syncStatus").textContent = text; }
function setAuthMessage(text) { $("#authMessage").textContent = text; }
function merge(incoming) {
  const map = new Map(tasks.map(t => [t.id,t]));
  for (const t of incoming) {
    const old = map.get(t.id);
    if (!old || new Date(t.updated_at || t.created_at || 0) >= new Date(old.updated_at || old.created_at || 0)) map.set(t.id,t);
  }
  tasks = [...map.values()].filter(t => !t.deleted_at);
  localWrite(); render();
}
async function loadCloud() {
  if (!user) return;
  const { data, error } = await supabase.from("tasks").select("*").eq("owner_id", user.id);
  if (error) { setStatus("同步暂不可用"); setAuthMessage("云端读取失败：" + error.message); return; }
  merge(data || []);
  await pushLocal();
  setStatus("云端已连接");
}
async function pushLocal() {
  if (!user || !navigator.onLine) return;
  const payload = tasks.map(t => ({id:t.id, owner_id:user.id, title:t.title, completed:!!t.completed, due_date:t.due_date || new Date().toISOString().slice(0,10), priority:t.priority || "medium", category:t.category || "个人", created_at:t.created_at || new Date().toISOString(), updated_at:t.updated_at || new Date().toISOString(), deleted_at:null}));
  if (!payload.length) return;
  const { error } = await supabase.from("tasks").upsert(payload, {onConflict:"id"});
  if (error) { setStatus("同步失败"); setAuthMessage("云端写入失败：" + error.message); }
}
function persist() { localWrite(); render(); if (user) pushLocal(); }
$("#taskForm").addEventListener("submit", e => {
  e.preventDefault();
  const title = $("#taskTitle").value.trim(); if (!title) return;
  const now = new Date().toISOString();
  tasks.unshift({id:crypto.randomUUID(), title, completed:false, priority:$("#priority").value, category:"个人", due_date:now.slice(0,10), created_at:now, updated_at:now});
  $("#taskTitle").value = ""; persist();
});
$("#tasks").addEventListener("click", e => {
  const li = e.target.closest("[data-id]"); if (!li) return;
  const t = tasks.find(x => x.id === li.dataset.id); if (!t) return;
  if (e.target.closest(".delete")) tasks = tasks.filter(x => x.id !== t.id);
  else if (e.target.closest(".check")) { t.completed = !t.completed; t.updated_at = new Date().toISOString(); }
  persist();
});
document.querySelectorAll(".filter").forEach(b => b.addEventListener("click", () => {
  filter = b.dataset.filter; document.querySelectorAll(".filter").forEach(x=>x.classList.toggle("active",x===b)); render();
}));
$("#login").addEventListener("click", async () => {
  const email = $("#email").value.trim(); if (!email) { setAuthMessage("请先输入邮箱。"); return; }
  const { error } = await supabase.auth.signInWithOtp({email, options:{emailRedirectTo:WEB_REDIRECT_URL}});
  setAuthMessage(error ? "发送失败：" + error.message : "登录链接已发送，请在此设备打开最新邮件中的链接。");
});
$("#logout").addEventListener("click", async () => { await supabase.auth.signOut(); });
async function authChanged(session) {
  user = session?.user || null;
  $("#logout").classList.toggle("hidden", !user);
  $("#login").classList.toggle("hidden", !!user);
  $("#email").classList.toggle("hidden", !!user);
  if (user) {
    setAuthMessage(`已登录：${user.email}。正在同步任务…`);
    await loadCloud();
    if (channel) await supabase.removeChannel(channel);
    channel = supabase.channel("focusflow-tasks").on("postgres_changes",{event:"*",schema:"public",table:"tasks",filter:`owner_id=eq.${user.id}`}, async () => {
      const {data} = await supabase.from("tasks").select("*").eq("owner_id",user.id); if (data) merge(data);
    }).subscribe();
  } else { setStatus("本地模式"); setAuthMessage("尚未连接云端账号；任务暂存在本设备。"); }
}

supabase.auth.onAuthStateChange((_event, session) => {
  queueMicrotask(() => authChanged(session));
});

async function initializeFocusFlow() {
  tasks = localRead();
  render();

  const { data: { session } } = await supabase.auth.getSession();
  await authChanged(session);

  window.addEventListener("online", () => {
    if (user) loadCloud();
  });

  setInterval(() => {
    if (user && navigator.onLine) loadCloud();
  }, 60000);

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
  }
}

initializeFocusFlow().catch(error => {
  console.error("FocusFlow initialization failed:", error);
  setStatus("初始化失败");
  setAuthMessage("应用初始化失败，请刷新页面后重试。");
});
