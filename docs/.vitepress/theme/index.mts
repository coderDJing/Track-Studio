import type { Theme } from 'vitepress'
import DefaultTheme from 'vitepress/theme'
import Home from './Home.vue'
import ProductShot from './ProductShot.vue'
import SiteLayout from './SiteLayout.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  Layout: SiteLayout,
  enhanceApp({ app }) {
    app.component('Home', Home)
    app.component('ProductShot', ProductShot)
  }
} satisfies Theme
