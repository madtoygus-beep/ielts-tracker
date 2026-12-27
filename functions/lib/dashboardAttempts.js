'use strict'

// Annotate only visible, deterministic heads. A reopened or ambiguous attempt
// still needs the original authorized state endpoint. Never include answers.
async function attachDashboardAttempts({ db, uid, visible, byCollection, configs, controlPath }) {
  const checks = []
  for (const [type, config] of Object.entries(configs)) {
    for (const row of byCollection[config.submissionCollection] || []) {
      const id = config.parentFields.map(field => row[field])
        .find(value => typeof value === 'string' && visible[type]?.has(value) && row.id === `${uid}_${value}`)
      if (id) checks.push({ row, id, ref: db.doc(controlPath(type, id)) })
    }
  }
  for (let offset = 0; offset < checks.length; offset += 150) {
    const batch = checks.slice(offset, offset + 150)
    const controls = await db.getAll(...batch.map(item => item.ref), { fieldMask: ['status'] })
    controls.forEach((control, i) => {
      if (control.exists && control.data()?.status === 'open') return
      batch[i].row.closedAttemptFor = batch[i].id
    })
  }
}

module.exports = { attachDashboardAttempts }
