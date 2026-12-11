const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray,
} = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const DEFAULT_APP_URL =
  process.env.RANGU_APP_URL || "https://rangu-app.vercel.app";
const PANEL_ORDERS_URL = `${DEFAULT_APP_URL.replace(/\/+$/, "")}/painel/pedidos`;
const ALLOWED_HOSTS = new Set([
  new URL(DEFAULT_APP_URL).host,
  "localhost:3000",
  "localhost:3099",
  "127.0.0.1:3000",
]);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let trayNoticeShown = false;

function getSettingsPath() {
  return path.join(app.getPath("userData"), "rangu-desktop-settings.json");
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(getSettingsPath(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      deviceName: typeof parsed.deviceName === "string" ? parsed.deviceName : "",
    };
  } catch {
    return { deviceName: "" };
  }
}

function saveSettings(next) {
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(next, null, 2), "utf8");
  } catch {
    // Ignora falha eventual de escrita de preferência
  }
}

function isAllowedSenderUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return ALLOWED_HOSTS.has(parsed.host);
  } catch {
    return false;
  }
}

function isInternalPanelNavigation(urlString) {
  try {
    const parsed = new URL(urlString);
    if (ALLOWED_HOSTS.has(parsed.host)) {
      return (
        parsed.pathname.startsWith("/painel") ||
        parsed.pathname.startsWith("/login") ||
        parsed.pathname.startsWith("/admin") ||
        parsed.pathname.startsWith("/auth") ||
        parsed.pathname.startsWith("/api/")
      );
    }
    // Permite fluxo OAuth do Mercado Pago dentro da janela do painel
    if (
      parsed.hostname.endsWith(".mercadopago.com.br") ||
      parsed.hostname.endsWith(".mercadopago.com") ||
      parsed.hostname.endsWith(".mercadolibre.com") ||
      parsed.hostname.endsWith(".mercadolivre.com.br")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function getIconPath() {
  const icoPath = path.join(__dirname, "..", "assets", "icon.ico");
  const pngPath = path.join(__dirname, "..", "assets", "icon.png");
  if (process.platform === "win32" && fs.existsSync(icoPath)) {
    return icoPath;
  }
  return pngPath;
}

async function listSystemPrinters() {
  if (!mainWindow || mainWindow.isDestroyed()) return [];
  try {
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: Boolean(p.isDefault),
    }));
  } catch {
    return [];
  }
}

async function printHtmlSilently({ html, format = "80mm", deviceName }) {
  if (typeof html !== "string" || html.trim().length === 0) {
    return { ok: false, error: "Conteúdo de comanda vazio." };
  }

  const settings = loadSettings();
  const targetDevice =
    typeof deviceName === "string" && deviceName.trim().length > 0
      ? deviceName.trim()
      : settings.deviceName || "";

  const tempFilePath = path.join(
    os.tmpdir(),
    `rangu-comanda-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.html`,
  );

  let printWin = null;
  try {
    fs.writeFileSync(tempFilePath, html, "utf8");

    printWin = new BrowserWindow({
      show: false,
      width: format === "80mm" ? 320 : 820,
      height: 600,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await printWin.loadFile(tempFilePath);

    // Pequeno respiro para renderizar fontes/layout antes de enviar para o spooler
    await new Promise((resolve) => setTimeout(resolve, 120));

    const printOptions = {
      silent: true,
      printBackground: true,
      margins: { marginType: "none" },
      ...(targetDevice ? { deviceName: targetDevice } : {}),
      ...(format === "80mm"
        ? { pageSize: { width: 80000, height: 297000 } }
        : { pageSize: "A4" }),
    };

    const result = await new Promise((resolve) => {
      printWin.webContents.print(printOptions, (success, failureReason) => {
        if (success) {
          resolve({ ok: true });
        } else {
          resolve({
            ok: false,
            error: failureReason || "Não foi possível imprimir na impressora.",
          });
        }
      });
    });

    return result;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao imprimir comanda.",
    };
  } finally {
    if (printWin && !printWin.isDestroyed()) {
      printWin.close();
    }
    try {
      fs.unlinkSync(tempFilePath);
    } catch {
      // Ignora erro ao remover temporário
    }
  }
}

function buildTestTicketHtml() {
  const now = new Date().toLocaleString("pt-BR");
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  @page { size: 80mm auto; margin: 0; }
  body { font-family: "Courier New", monospace; width: 72mm; margin: 0 auto; padding: 8px 4px; color: #000; font-size: 12px; }
  .center { text-align: center; }
  .line { border-top: 1px dashed #000; margin: 8px 0; }
  h1 { font-size: 15px; margin: 0 0 4px; }
</style>
</head>
<body>
  <div class="center">
    <h1>RANGU PAINEL</h1>
    <div>Teste de impressao direta</div>
  </div>
  <div class="line"></div>
  <div>Status: Impressora conectada!</div>
  <div>Data/Hora: ${now}</div>
  <div class="line"></div>
  <div class="center">Pronto para imprimir pedidos automaticamente.</div>
</body>
</html>`;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

async function refreshTrayMenu() {
  if (!tray) return;

  const settings = loadSettings();
  const printers = await listSystemPrinters();
  const loginSettings = app.getLoginItemSettings();

  const printerSubmenu = [
    {
      label: "Impressora padrão do Windows",
      type: "radio",
      checked: !settings.deviceName,
      click: () => {
        saveSettings({ ...settings, deviceName: "" });
        void refreshTrayMenu();
      },
    },
    ...(printers.length > 0 ? [{ type: "separator" }] : []),
    ...printers.map((printer) => ({
      label: printer.isDefault
        ? `${printer.displayName} (padrão)`
        : printer.displayName,
      type: "radio",
      checked: settings.deviceName === printer.name,
      click: () => {
        saveSettings({ ...settings, deviceName: printer.name });
        void refreshTrayMenu();
      },
    })),
  ];

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Abrir RANGU Painel",
      click: () => showMainWindow(),
    },
    { type: "separator" },
    {
      label: "Impressora de comandas",
      submenu: printerSubmenu,
    },
    {
      label: "Testar impressão agora",
      click: () => {
        void printHtmlSilently({
          html: buildTestTicketHtml(),
          format: "80mm",
        });
      },
    },
    { type: "separator" },
    {
      label: "Iniciar com o Windows",
      type: "checkbox",
      checked: Boolean(loginSettings.openAtLogin),
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
        void refreshTrayMenu();
      },
    },
    { type: "separator" },
    {
      label: "Sair do RANGU",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
}

function setupTray() {
  const icon = nativeImage.createFromPath(getIconPath());
  tray = new Tray(icon);
  tray.setToolTip("RANGU Painel — Pedidos e impressão automática");
  tray.on("double-click", () => showMainWindow());
  tray.on("click", () => showMainWindow());
  tray.on("right-click", () => {
    void refreshTrayMenu().then(() => tray?.popUpContextMenu());
  });
  void refreshTrayMenu();
}

function buildOfflineHtml(targetUrl) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>RANGU Painel — Sem conexão</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #F7F6F3; color: #191919; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
  .card { background: #fff; border: 1px solid #E8E6E1; border-radius: 20px; padding: 32px; max-width: 420px; text-align: center; box-shadow: 0 12px 30px rgba(0,0,0,0.06); }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { font-size: 14px; color: #66635E; line-height: 1.5; margin: 0 0 20px; }
  button { background: #EA3D15; color: #fff; border: 0; border-radius: 999px; padding: 12px 24px; font-weight: 700; font-size: 14px; cursor: pointer; }
  button:hover { background: #D13410; }
</style>
</head>
<body>
  <div class="card">
    <h1>Sem conexão com a internet</h1>
    <p>Verifique a internet deste computador e clique abaixo para reconectar ao RANGU Painel.</p>
    <button onclick="window.location.href='${targetUrl}'">Tentar novamente</button>
  </div>
</body>
</html>`;
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: "RANGU Painel",
    icon: getIconPath(),
    autoHideMenuBar: true,
    backgroundColor: "#F7F6F3",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      partition: "persist:rangu-painel",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternalPanelNavigation(url)) {
      mainWindow.loadURL(url);
      return { action: "deny" };
    }
    void shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode) => {
    // Ignora cancelamentos de redirecionamento (-3)
    if (errorCode === -3) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      void mainWindow.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(
          buildOfflineHtml(PANEL_ORDERS_URL),
        )}`,
      );
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    void refreshTrayMenu();
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      if (!trayNoticeShown && tray && process.platform === "win32") {
        trayNoticeShown = true;
        tray.displayBalloon({
          title: "RANGU Painel continua ativo",
          content:
            "O painel ficou perto do relógio para continuar tocando o aviso e imprimindo novos pedidos.",
        });
      }
    }
  });

  void mainWindow.loadURL(PANEL_ORDERS_URL);
}

// Garante apenas uma instância do aplicativo aberta no computador
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    showMainWindow();
  });

  app.whenReady().then(() => {
    ipcMain.handle("rangu:print-html", async (event, payload) => {
      if (!isAllowedSenderUrl(event.senderFrame?.url || "")) {
        return { ok: false, error: "Origem não autorizada." };
      }
      return printHtmlSilently(payload || {});
    });

    ipcMain.handle("rangu:list-printers", async (event) => {
      if (!isAllowedSenderUrl(event.senderFrame?.url || "")) {
        return [];
      }
      return listSystemPrinters();
    });

    ipcMain.handle("rangu:get-selected-printer", (event) => {
      if (!isAllowedSenderUrl(event.senderFrame?.url || "")) {
        return "";
      }
      return loadSettings().deviceName;
    });

    ipcMain.handle("rangu:set-selected-printer", (event, deviceName) => {
      if (!isAllowedSenderUrl(event.senderFrame?.url || "")) {
        return { ok: false };
      }
      const next = {
        deviceName: typeof deviceName === "string" ? deviceName.trim() : "",
      };
      saveSettings(next);
      void refreshTrayMenu();
      return { ok: true };
    });

    createMainWindow();
    setupTray();
  });

  app.on("before-quit", () => {
    isQuitting = true;
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
