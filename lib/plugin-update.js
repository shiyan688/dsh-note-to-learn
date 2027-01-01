import manifest from '../package.json' with { type: 'json' }
import { t } from './i18n.js'
import { button, element as el, openDialog } from './note-ui.js'

const { name, version } = manifest

export async function checkUpdate(manager) {
  if (!manager?.listVersions || !manager.updateBundle) return { kind: 'unsupported' }
  const reply = await manager.listVersions(name, {})
  if (!reply.ok) throw new Error(reply.error.message)
  const list = reply.value
  if (list.status === 'refused') {
    if (list.problem === 'not-updatable') return { kind: 'local' }
    throw new Error(list.reason)
  }
  // DSH checks the installed version, peer dependencies and host compatibility.
  const stable = list.versions.filter(item => !item.prerelease && item.deprecated === undefined && item.bundle)
  const target = stable.find(item => !item.incompatible)
  if (!target && list.omitted > 0) return { kind: 'limited' }
  if (!target) return { kind: stable.length ? 'incompatible' : 'current', installed: list.installed }
  return { kind: 'available', installed: list.installed, version: target.version, registry: list.registry }
}

export async function installUpdate(manager, update, save) {
  await save()
  const reply = await manager.updateBundle(name, update.version, {
    registry: update.registry, requestId: crypto.randomUUID(),
  })
  if (!reply.ok) throw new Error(reply.error.message)
  const { result, restore, step } = reply.value
  if (step === 'install' && !result.error && ['applied', 'restart-required'].includes(result.application)) {
    return result.application === 'restart-required'
      ? t('已安装 v{0}，重启 DSH 后生效。', result.version ?? update.version)
      : t('已更新到 v{0}。', result.version ?? update.version)
  }
  if (restore && !restore.error && ['applied', 'restart-required'].includes(restore.application))
    throw new Error(t('更新失败，DSH 已恢复原版本。'))
  throw new Error(result.error?.message || result.error?.diagnostic || t('更新未完成，请在 DSH 插件管理中查看详情。'))
}

// Cordis changed the separator for associated services in DSH 0.4.
export function pluginManagerFor(ctx) {
  return ctx.get('remote:pluginManager') ?? ctx.get('remote.pluginManager')
}

export function showPluginUpdate(ctx, save) {
  const manager = pluginManagerFor(ctx)
  const navigation = ctx.get('pluginNavigation')
  return openDialog(t('学习笔记更新'), ({ body, actions, leave }) => {
    const status = el('p', { role: 'status' }, t('正在检查 v{0} 的可用更新…', version))
    const close = button(t('关闭'), () => leave())
    body.append(status)
    actions.append(close)
    const showManagement = () => {
      if (navigation?.openBundle) actions.prepend(button(t('打开插件管理'), () => {
        leave()
        navigation.openBundle(name)
      }))
    }
    const failed = error => {
      status.textContent = error.message || t('检查更新失败，请重试。')
      actions.replaceChildren(close)
      showManagement()
    }
    checkUpdate(manager).then(update => {
      if (!status.isConnected) return
      if (update.kind === 'available') {
        status.textContent = t('当前 v{0}，可更新到 v{1}。更新前会保存已打开的笔记。', update.installed, update.version)
        const install = button(t('一键更新'), async () => {
          install.disabled = true
          status.textContent = t('正在安装 v{0}…', update.version)
          try {
            status.textContent = await installUpdate(manager, update, save)
            actions.replaceChildren(close)
          } catch (error) { failed(error) }
        }, { className: 'ntl-primary' })
        actions.prepend(install)
        return
      }
      if (update.kind === 'current') {
        status.textContent = t('已是最新兼容版本 v{0}。', update.installed)
        return
      }
      if (update.kind === 'local') {
        status.textContent = t('当前 v{0}。本地安装包或 Git 版本请在插件管理中升级。切换至 npm 可启用一键更新。下方安装名对应当前版本。', version)
        const spec = name + '@' + version
        const row = el('div', { className: 'ntl-dialog-row ntl-install-spec' }, el('code', {}, spec))
        if (navigator.clipboard?.writeText) {
          const copy = button(t('复制安装名'), async () => {
            try {
              await navigator.clipboard.writeText(spec)
              copy.textContent = t('已复制')
            } catch { copy.textContent = t('请手动复制') }
          })
          row.append(copy)
        }
        body.append(row)
      } else if (update.kind === 'incompatible') {
        status.textContent = t('新版本与当前 DSH 不兼容，请在插件管理中查看要求。')
      } else if (update.kind === 'limited') {
        status.textContent = t('DSH 只返回了部分版本，未找到兼容的正式版。')
      } else status.textContent = t('当前 DSH 未提供插件更新服务。')
      showManagement()
    }).catch(failed)
  })
}
