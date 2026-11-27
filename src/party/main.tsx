import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PartyApp } from './party-app'
import '@/styles.css'
import './party.css'
import './remote.css'

createRoot(document.getElementById('app')!).render(<StrictMode><PartyApp /></StrictMode>)
