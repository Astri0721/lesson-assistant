import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import './styles.css'
import { setupNaive } from './plugins/naive'

const app = createApp(App)
app.use(createPinia())
setupNaive(app)
app.mount('#app')
