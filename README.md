# Featured App (monorepo)

| Folder | What it is |
| --- | --- |
| [`electron-app/`](electron-app/) | Desktop app (Electron + Vite) |
| [`react-native-app/`](react-native-app/) | Mobile app (React Native, iOS + Android) |
| [`vs-code/`](vs-code/) | MobileCode — VS Code–style editor, terminal and Claude CLI over SSH (React Native, Android) |

Each app has its own `package.json` and `node_modules`; run commands from inside its folder:

```sh
cd electron-app && npm install && npm run dev
cd react-native-app && npm install && npm start
cd vs-code && npm install && npm start
```
