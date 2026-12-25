// Веб-версия firebase.ts: в браузере нет getReactNativePersistence, вход хранится через browserLocalPersistence.
// Конфигурация — та же, что в firebase.ts (при изменении править оба файла).
import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { initializeAuth, getAuth, browserLocalPersistence, Auth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyDzOHJpKI-UcvTteLbLgs8_wiNLQvdCkfE",
  authDomain: "printersapp-545bb.firebaseapp.com",
  projectId: "printersapp-545bb",
  storageBucket: "printersapp-545bb.firebasestorage.app",
  messagingSenderId: "119571747159",
  appId: "1:119571747159:web:51d58d2b668661b210ee12"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);

// При горячей перезагрузке (Fast Refresh) Auth уже инициализирован — тогда берём существующий экземпляр.
let authInstance: Auth;
try {
  authInstance = initializeAuth(app, { persistence: browserLocalPersistence });
} catch {
  authInstance = getAuth(app);
}
export const auth = authInstance;
