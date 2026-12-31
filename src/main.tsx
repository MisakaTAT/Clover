import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@/App'
import { applyLanguage } from '@/app/i18n'
import { installContextMenuGuard, installSelectionGuard } from '@/app/init-context-menu-guard'
import { loadSettings } from '@/app/settings-store'
import '@/app/styles/index.css'

installSelectionGuard()
installContextMenuGuard({ isProd: import.meta.env.PROD })

void applyLanguage(loadSettings().language).finally(() => {
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
})
