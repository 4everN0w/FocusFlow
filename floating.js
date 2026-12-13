
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

const isDesktop = () => {
  return (
    "__TAURI_INTERNALS__" in window
  );
};

async function setupFloatingMode() {
  const button = document.querySelector("#floatingToggle");

  if (!button || !isDesktop()) return;

  button.classList.remove("hidden");

  const appWindow = getCurrentWindow();
  let floating = false;

  button.addEventListener("click", async () => {
    try {
      if (!floating) {
        await appWindow.setSize(
          new (await import("@tauri-apps/api/dpi")).LogicalSize(760, 680)
        );
        await appWindow.setAlwaysOnTop(true);
        await appWindow.setDecorations(false);

        floating = true;
        button.textContent = "退出悬浮";
        document.body.classList.add("floating-mode");
      } else {
        await appWindow.setAlwaysOnTop(false);
        await appWindow.setDecorations(true);
        await appWindow.setSize(
          new (await import("@tauri-apps/api/dpi")).LogicalSize(1050, 780)
        );

        floating = false;
        button.textContent = "悬浮模式";
        document.body.classList.remove("floating-mode");
      }
    } catch (error) {
      console.error("Floating mode error:", error);
      alert("悬浮模式切换失败，请检查桌面版本。");
    }
  });
}

setupFloatingMode();
