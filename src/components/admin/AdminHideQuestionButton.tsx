'use client'

import React, { useState, useEffect } from 'react'
import { EyeOff, Loader2 } from 'lucide-react'

interface AdminHideQuestionButtonProps {
  questionId: number
  onHidden?: (hiddenId: number) => void
}

export function AdminHideQuestionButton({ questionId, onHidden }: AdminHideQuestionButtonProps) {
  const [isAdmin, setIsAdmin] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    fetch('/ard/api/auth/me')
      .then(res => res.json())
      .then(data => {
        if (data.isAdmin) {
          setIsAdmin(true)
        }
      })
      .catch(() => {})
  }, [])

  if (!isAdmin) return null

  const handleHide = async () => {
    setLoading(true)
    try {
      const res = await fetch(`/ard/api/questions/${questionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isHidden: true }),
      })
      const data = await res.json()

      if (res.ok && data.success) {
        onHidden?.(questionId)
      } else {
        alert(data.error || 'Failed to hide question.')
      }
    } catch (err) {
      console.error('Error hiding question:', err)
      alert('Network error while attempting to hide question.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleHide}
      disabled={loading}
      title="Admin only: Hide this question from all users (reversible from Admin Panel)"
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 transition-colors disabled:opacity-50 cursor-pointer shadow-2xs"
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
      ) : (
        <EyeOff className="w-3.5 h-3.5 text-amber-600" />
      )}
      <span>{loading ? 'Hiding...' : 'Hide (Admin)'}</span>
    </button>
  )
}
