import { initializeApp, getApps, getApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import { initializeAuth, getAuth, Auth } from "firebase/auth";
// getReactNativePersistence есть в React Native-сборке firebase/auth, но отсутствует в её общих TS-типах
// @ts-expect-error -- экспорт существует во время выполнения в React Native
import { getReactNativePersistence } from "firebase/auth";
import AsyncStorage from "@react-native-async-storage/async-storage";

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

// Сессия входа сохраняется в AsyncStorage, чтобы не входить заново после перезапуска приложения.
// При горячей перезагрузке (Fast Refresh) Auth уже инициализирован — тогда берём существующий экземпляр.
let authInstance: Auth;
try {
  authInstance = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch {
  authInstance = getAuth(app);
}
export const auth = authInstance;
