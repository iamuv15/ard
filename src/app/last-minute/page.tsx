import LastMinuteClient from '@/components/LastMinuteClient'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Last Minute Practice | Ardshala',
  description:
    'PYQ-backed priority practice sets (Must Do, High Yield, Optional) with Timed Quiz and untimed Practice modes.',
}

export default function LastMinutePage() {
  return <LastMinuteClient />
}
