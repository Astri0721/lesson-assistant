import { nextTick, ref, watch, type Ref } from 'vue'

export function useListDetail(id: Ref<string>, initial: boolean) {
  const showingDetail = ref(initial)
  const listPane = ref<HTMLElement>()
  const backButton = ref<HTMLButtonElement>()
  let previous: HTMLElement | null = null

  function showDetail() {
    if (listPane.value?.contains(document.activeElement)) previous = document.activeElement as HTMLElement
    showingDetail.value = true
    void nextTick(() => {
      if (backButton.value?.offsetWidth) backButton.value.focus()
    })
  }

  function showList() {
    showingDetail.value = false
    void nextTick(() => {
      const target = previous?.isConnected ? previous : listPane.value?.querySelector<HTMLElement>('.active, button')
      target?.focus()
    })
  }

  watch(id, value => {
    if (!value) showList()
  })
  return { showingDetail, listPane, backButton, showList, showDetail }
}
