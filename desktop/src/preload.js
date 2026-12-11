const { contextBridge, ipcRenderer } = require("electron");
const pkg = require("../package.json");

contextBridge.exposeInMainWorld("ranguDesktop", {
  isDesktopApp: true,
  version: pkg.version,
  printHtml: (payload) => ipcRenderer.invoke("rangu:print-html", payload),
  listPrinters: () => ipcRenderer.invoke("rangu:list-printers"),
  getSelectedPrinter: () => ipcRenderer.invoke("rangu:get-selected-printer"),
  setSelectedPrinter: (deviceName) =>
    ipcRenderer.invoke("rangu:set-selected-printer", deviceName),
});
