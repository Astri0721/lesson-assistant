import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import './styles.css'
import { setupNaive } from './plugins/naive'

const userAgent = navigator.userAgent
document.documentElement.dataset.platform = /Mac/i.test(userAgent) ? 'mac' : /Win/i.test(userAgent) ? 'win' : 'linux'

const app = createApp(App)
app.use(createPinia())
setupNaive(app)
app.mount('#app')
