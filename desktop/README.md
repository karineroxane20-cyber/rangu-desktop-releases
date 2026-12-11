# RANGU Painel — App Desktop (Windows)

Aplicativo oficial para Windows que abre o painel do RANGU (`https://rangu-app.vercel.app/painel/pedidos`) com:

- **Impressão automática 100% silenciosa** na impressora térmica padrão do Windows (ou escolhida no menu perto do relógio), sem abrir janela de confirmação.
- **Login salvo automaticamente** (sem precisar entrar de novo a cada abertura).
- **Ícone na bandeja do Windows** para manter alerta sonoro e auto-impressão ativos durante todo o expediente.

## Gerar o instalador `.exe`

### Pelo GitHub Actions (recomendado)
Crie uma tag `desktop-v1.0.0` (ou execute o workflow **Build RANGU Desktop (Windows)** na aba Actions do GitHub). O instalador `RANGU-Painel-Setup.exe` será publicado automaticamente em **Releases**.

### Localmente em um PC Windows
```bash
cd desktop
npm install
npm run dist:win
```
O instalador será gerado em `desktop/dist/RANGU-Painel-Setup.exe`.
