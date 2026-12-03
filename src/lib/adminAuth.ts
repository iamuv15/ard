import { cookies } from 'next/headers'

export async function checkAdminAuth(): Promise<boolean> {
  const cookieStore = await cookies()
  const sessionCookie = cookieStore.get('admin_session')
  return Boolean(
    sessionCookie &&
      (sessionCookie.value === 'true' || sessionCookie.value === 'authenticated')
  )
}
