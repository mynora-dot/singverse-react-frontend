import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { initTheme } from '@/components/site-header'
import { WorkbenchProvider } from '@/components/workbench/provider'
import { router } from './router'
import '@/styles.css'

initTheme()
createRoot(document.getElementById('app')!).render(<StrictMode><WorkbenchProvider><RouterProvider router={router} /></WorkbenchProvider></StrictMode>)
