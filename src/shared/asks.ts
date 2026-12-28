/** Someone asked you to review a pull request. */
export interface ReviewAsk {
  id: string
  from: string
  repo: string
  pr: string
  title: string
  createdAt: string
  /** Which of your teams it came through. */
  teamId: string
  teamName: string
}

export interface Teammate {
  id: string
  name: string
}
