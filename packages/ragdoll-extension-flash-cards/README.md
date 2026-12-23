# @vokality/ragdoll-extension-flash-cards

Flash cards extension for Ragdoll. Provides deck/card tools and a typed-answer review slot with simple spaced repetition.

Users can attach a deck to a message by typing `@`. The model then receives every card in it, including the answers.

A review can happen on the card or in chat. `startReview` returns the first question without its answer, and `answerReviewCard` checks a reply, rates it and returns the next question. A right answer is rated Easy and a miss Again. Pass `all` to `startReview` to practise cards that aren’t due. `removeDeck` and `removeCard` need the user’s approval.

When a review finishes (last rating or End), the extension publishes a `review.completed` conversation event with grades and ratings so the host agent can react.

Hosts must provide `timers`. The card schedules a refresh for the next due time and checks again when the host reports a resume. After a review it shows the score and a missed question when available.

Answers share the input limit of 2,000 characters. For older decks, **Split long answers** divides oversized answers into reviewable parts.
