;; Employee Batch Payment Smart Contract
;; Allows authorized payroll managers to send batch payments to multiple employees

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-authorized (err u101))
(define-constant err-insufficient-balance (err u102))
(define-constant err-invalid-amount (err u103))
(define-constant err-payment-failed (err u104))
(define-constant err-already-exists (err u105))
(define-constant err-not-found (err u106))

;; Data Variables
(define-data-var payment-nonce uint u0)

;; Data Maps
(define-map authorized-managers principal bool)
(define-map employees principal {active: bool, total-received: uint})
(define-map payment-records uint {
    manager: principal,
    timestamp: uint,
    total-amount: uint,
    recipient-count: uint
})

;; Initialize contract owner as authorized manager
(map-set authorized-managers contract-owner true)

;; Private Functions
(define-private (get-current-time)
    stacks-block-height
)

;; Read-Only Functions
(define-read-only (is-authorized (manager principal))
    (default-to false (map-get? authorized-managers manager))
)

(define-read-only (get-employee-info (employee principal))
    (map-get? employees employee)
)

(define-read-only (get-payment-record (payment-id uint))
    (map-get? payment-records payment-id)
)

(define-read-only (get-current-nonce)
    (var-get payment-nonce)
)

;; Public Functions

;; Add authorized payroll manager
(define-public (add-manager (manager principal))
    (begin
        (asserts! (is-eq tx-sender contract-owner) err-owner-only)
        (asserts! (is-none (map-get? authorized-managers manager)) err-already-exists)
        (ok (map-set authorized-managers manager true))
    )
)

;; Remove payroll manager
(define-public (remove-manager (manager principal))
    (begin
        (asserts! (is-eq tx-sender contract-owner) err-owner-only)
        (asserts! (not (is-eq manager contract-owner)) err-owner-only)
        (ok (map-delete authorized-managers manager))
    )
)

;; Register employee
(define-public (register-employee (employee principal))
    (begin
        (asserts! (is-authorized tx-sender) err-not-authorized)
        (asserts! (is-none (map-get? employees employee)) err-already-exists)
        (ok (map-set employees employee {active: true, total-received: u0}))
    )
)

;; Deactivate employee
(define-public (deactivate-employee (employee principal))
    (begin
        (asserts! (is-authorized tx-sender) err-not-authorized)
        (let ((employee-data (unwrap! (map-get? employees employee) err-not-found)))
            (ok (map-set employees employee 
                (merge employee-data {active: false})))
        )
    )
)

;; Single payment helper
(define-private (process-single-payment (payment {recipient: principal, amount: uint}))
    (let (
        (recipient (get recipient payment))
        (amount (get amount payment))
        (employee-data (unwrap! (map-get? employees recipient) err-not-found))
    )
        (begin
            (asserts! (get active employee-data) err-not-authorized)
            (asserts! (> amount u0) err-invalid-amount)
            (try! (stx-transfer? amount tx-sender recipient))
            (map-set employees recipient 
                (merge employee-data 
                    {total-received: (+ (get total-received employee-data) amount)}
                )
            )
            (ok true)
        )
    )
)

;; Batch payment to multiple employees
(define-public (batch-payment (payments (list 50 {recipient: principal, amount: uint})))
    (let (
        (payment-id (var-get payment-nonce))
        (total-amount (fold + (map get-amount payments) u0))
        (recipient-count (len payments))
    )
        (begin
            (asserts! (is-authorized tx-sender) err-not-authorized)
            (asserts! (> recipient-count u0) err-invalid-amount)
            
            ;; Process all payments
            (try! (fold check-payment-result 
                (map process-single-payment payments) 
                (ok true)))
            
            ;; Record payment batch
            (map-set payment-records payment-id {
                manager: tx-sender,
                timestamp: stacks-block-height,
                total-amount: total-amount,
                recipient-count: recipient-count
            })
            
            ;; Increment nonce
            (var-set payment-nonce (+ payment-id u1))
            
            (ok payment-id)
        )
    )
)

;; Helper function to get amount from payment tuple
(define-private (get-amount (payment {recipient: principal, amount: uint}))
    (get amount payment)
)

;; Helper function to check payment results
(define-private (check-payment-result (payment-result (response bool uint)) (acc (response bool uint)))
    (match acc
        ok-value (match payment-result
            ok-val (ok true)
            err-val (err err-val)
        )
        err-value (err err-value)
    )
)

;; Withdraw remaining contract balance (owner only)
(define-public (withdraw-balance (amount uint) (recipient principal))
    (begin
        (asserts! (is-eq tx-sender contract-owner) err-owner-only)
        (asserts! (> amount u0) err-invalid-amount)
        (stx-transfer? amount (as-contract tx-sender) recipient)
    )
)

;; Fund contract
(define-public (fund-contract (amount uint))
    (stx-transfer? amount tx-sender (as-contract tx-sender))
)