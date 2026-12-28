import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Menu } from 'lucide-react'
import { useLocation, useSearch } from 'wouter'
import Sider from '@/layouts/sider/sider'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/shared/components/dialog'

export function NavigationDrawer() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const [location] = useLocation()
  const search = useSearch()

  useEffect(() => setOpen(false), [location, search])
  useEffect(() => {
    if (!open || !window.matchMedia) return
    const wideLayout = window.matchMedia('(min-width: 64rem)')
    const close = () => setOpen(false)
    wideLayout.addEventListener('change', close)
    return () => wideLayout.removeEventListener('change', close)
  }, [open])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="ghost" size="icon" className="lg:hidden" />}
        title={t('ui.nav.openMenu')}
        aria-label={t('ui.nav.openMenu')}
      >
        <Menu />
      </DialogTrigger>
      <DialogContent
        ref={contentRef}
        initialFocus={contentRef}
        showCloseButton={false}
        zoom={false}
        className="top-0 left-0 flex h-dvh w-[272px] translate-x-0 translate-y-0 gap-0 rounded-none p-0 duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none data-open:slide-in-from-left data-closed:duration-220 data-closed:slide-out-to-left"
      >
        <DialogTitle className="sr-only">{t('ui.nav.navigation')}</DialogTitle>
        <Sider onClose={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}
