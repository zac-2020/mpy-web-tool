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
        <el-col :span="8">
          <h2>{{ title }}</h2>
          <p v-if="description">{{ description }}</p>
        </el-col>
        <el-col v-if="$slots.actions" :span="16" class="workspace-page-actions">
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
