<script setup>
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: "" },
})
</script>

<template>
  <section class="workspace workspace-page">
    <header class="workspace-page-header">
      <el-row :gutter="16" align="middle" justify="space-between">
        <el-col :xs="24" :sm="15" :md="16">
          <h2>{{ title }}</h2>
          <p v-if="description">{{ description }}</p>
        </el-col>
        <el-col v-if="$slots.actions" :xs="24" :sm="9" :md="8" class="workspace-page-actions">
          <slot name="actions" />
        </el-col>
      </el-row>
    </header>

    <main class="workspace-page-body">
      <slot />
    </main>

    <footer v-if="$slots.footer" class="workspace-page-footer">
      <slot name="footer" />
    </footer>
  </section>
</template>
