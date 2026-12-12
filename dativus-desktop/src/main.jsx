import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import Pen from './Pen.jsx'

// 같은 번들을 두 창이 쓴다: index.html → Dati, index.html#pen → 깃펜
const isPen = window.location.hash === '#pen'
createRoot(document.getElementById('root')).render(<StrictMode>{isPen ? <Pen /> : <App />}</StrictMode>)
