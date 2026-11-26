import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PartyApp } from './party-app'
import './party.css'
import './remote.css'
import './phone-preview.css'
import './television-picker.css'
import './party-compact.css'

createRoot(document.getElementById('app')!).render(<StrictMode><PartyApp /></StrictMode>)
