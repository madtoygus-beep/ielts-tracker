import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { useNavigate } from 'react-router-dom'
import { auth } from '../firebaseCore'

export function useSignedInUid() {
  const navigate = useNavigate()
  const [uid, setUid] = useState(null)
  useEffect(() => onAuthStateChanged(auth, user => {
    setUid(user?.uid || null)
    if (!user) navigate('/login', { replace: true })
  }), [navigate])
  return uid
}
