import { act } from 'react'

export async function openFilter(label: string) {
  const trigger = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot=select-trigger]')).find(
    (button) => button.getAttribute('aria-label') === label
  )
  if (!trigger) throw new Error('Missing filter ' + label)
  await act(async () => {
    trigger.focus()
    trigger.click()
    // Base UI schedules mounting the options on the tick after focus.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '')
  if (!list) throw new Error('Missing options for ' + label)
  const options = Array.from(list.querySelectorAll<HTMLElement>('[role=option]'))
  return {
    trigger,
    options,
    async choose(text: string) {
      const item = options.find((option) => option.textContent === text)
      if (!item) throw new Error('Missing option ' + text)
      await act(async () => item.click())
      // Closing the list restores focus to the trigger.
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))
    },
  }
}
