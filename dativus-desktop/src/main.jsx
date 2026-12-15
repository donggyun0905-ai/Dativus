import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import Pen from './Pen.jsx'
import Settings from './Settings.jsx'
import Bubble from './Bubble.jsx'
import Panel from './Panel.jsx'

// 같은 번들을 여러 창이 쓴다: index.html → Dati, 나머지는 # 뒤의 이름으로
const PAGES = { '#pen': Pen, '#settings': Settings, '#bubble': Bubble, '#panel': Panel }
const hash = window.location.hash
const Page = PAGES[hash] ?? App
if (PAGES[hash]) document.documentElement.classList.add(`${hash.slice(1)}-window`)
createRoot(document.getElementById('root')).render(<StrictMode><Page /></StrictMode>)
