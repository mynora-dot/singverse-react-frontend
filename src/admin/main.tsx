import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { initTheme } from '@/components/site-header'
import { router } from './router'
import '@/styles.css'

initTheme()
createRoot(document.getElementById('app')!).render(<StrictMode><RouterProvider router={router} /></StrictMode>)
