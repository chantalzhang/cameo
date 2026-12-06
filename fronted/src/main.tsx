import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/baskervville/latin-400.css'
import '@fontsource/plus-jakarta-sans/latin-400.css'
import '@fontsource/plus-jakarta-sans/latin-500.css'
import '@fontsource/montserrat/latin-600.css'
import '@fontsource/roboto/latin-500.css'
import './styles.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
