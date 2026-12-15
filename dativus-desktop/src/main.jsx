import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import Pen from './Pen.jsx'
import Settings from './Settings.jsx'

// 같은 번들을 세 창이 쓴다: index.html → Dati, #pen → 깃펜, #settings → 설정창
const page = window.location.hash
if (page === '#settings') document.documentElement.classList.add('settings-window')
createRoot(document.getElementById('root')).render(<StrictMode>{page === '#pen' ? <Pen /> : page === '#settings' ? <Settings /> : <App />}</StrictMode>)
