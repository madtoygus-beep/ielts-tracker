// Warm the SDK on password focus without fetching user data. Submission also
// awaits the import for autofill and keyboard users who never focus the field.
export async function loadProfileReader() {
  try {
    const { readAccountProfile } = await import('../firebaseFirestore')
    return readAccountProfile
  } catch (error) {
    console.warn('Could not load the account profile service:', error)
    return null
  }
}
