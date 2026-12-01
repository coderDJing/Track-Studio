<script setup lang="ts">
import { computed, provide } from 'vue'
import { dataSymbol, useData } from 'vitepress'
import DefaultTheme from 'vitepress/theme'

const data = useData()
// The default language switcher assumes every page has a translation.
provide(dataSymbol, {
  ...data,
  site: computed(() => {
    const site = data.site.value
    if (data.frontmatter.value.hasTranslation) return site
    const locale = data.localeIndex.value
    return { ...site, locales: { [locale]: site.locales[locale] } }
  })
})
</script>

<template>
  <DefaultTheme.Layout />
</template>
