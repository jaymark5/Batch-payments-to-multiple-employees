import { describe, it, expect, beforeEach } from 'vitest';
import { Cl } from '@stacks/transactions';

// Mock Clarinet test environment
const accounts = {
  deployer: 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM',
  manager1: 'ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5',
  employee1: 'ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG',
  employee2: 'ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC',
  employee3: 'ST2NEB84ASENDXKYGJPQW86YXQCEFEX2ZQPG87ND',
};

// Simulated contract calls and responses
class ContractSimulator {
  private state = {
    owner: accounts.deployer,
    managers: new Map([[accounts.deployer, true]]),
    employees: new Map(),
    paymentNonce: 0,
    paymentRecords: new Map(),
    balances: new Map([[accounts.deployer, 10000000000]]),
  };

  callPublic(contract: string, method: string, args: any[], sender: string) {
    switch (method) {
      case 'add-manager':
        return this.addManager(args[0], sender);
      case 'register-employee':
        return this.registerEmployee(args[0], sender);
      case 'batch-payment':
        return this.batchPayment(args[0], sender);
      case 'fund-contract':
        return this.fundContract(args[0], sender);
      default:
        return { success: false, error: 'Unknown method' };
    }
  }

  callReadOnly(contract: string, method: string, args: any[]) {
    switch (method) {
      case 'is-authorized':
        return Cl.bool(this.state.managers.has(args[0]) || false);
      case 'get-employee-info':
        const emp = this.state.employees.get(args[0]);
        return emp ? Cl.some(Cl.tuple({ active: Cl.bool(emp.active), totalReceived: Cl.uint(emp.totalReceived) })) : Cl.none();
      case 'get-current-nonce':
        return Cl.uint(this.state.paymentNonce);
      default:
        return Cl.none();
    }
  }

  private addManager(manager: string, sender: string) {
    if (sender !== this.state.owner) {
      return { success: false, error: 100 };
    }
    if (this.state.managers.has(manager)) {
      return { success: false, error: 105 };
    }
    this.state.managers.set(manager, true);
    return { success: true, value: Cl.bool(true) };
  }

  private registerEmployee(employee: string, sender: string) {
    if (!this.state.managers.has(sender)) {
      return { success: false, error: 101 };
    }
    if (this.state.employees.has(employee)) {
      return { success: false, error: 105 };
    }
    this.state.employees.set(employee, { active: true, totalReceived: 0 });
    return { success: true, value: Cl.bool(true) };
  }

  private batchPayment(payments: any[], sender: string) {
    if (!this.state.managers.has(sender)) {
      return { success: false, error: 101 };
    }

    const paymentId = this.state.paymentNonce;
    let totalAmount = 0;

    for (const payment of payments) {
      const recipient = payment.recipient;
      const amount = payment.amount;

      const emp = this.state.employees.get(recipient);
      if (!emp || !emp.active) {
        return { success: false, error: 106 };
      }

      emp.totalReceived += amount;
      totalAmount += amount;
    }

    this.state.paymentRecords.set(paymentId, {
      manager: sender,
      totalAmount,
      recipientCount: payments.length,
    });

    this.state.paymentNonce++;
    return { success: true, value: Cl.uint(paymentId) };
  }

  private fundContract(amount: number, sender: string) {
    return { success: true, value: Cl.bool(true) };
  }
}

describe('Batch Payment Contract Tests', () => {
  let simulator: ContractSimulator;
  const contractName = 'batch-payment';

  beforeEach(() => {
    simulator = new ContractSimulator();
  });

  it('should allow owner to add manager', () => {
    const result = simulator.callPublic(
      contractName,
      'add-manager',
      [accounts.manager1],
      accounts.deployer
    );

    expect(result.success).toBe(true);

    const isAuth = simulator.callReadOnly(contractName, 'is-authorized', [accounts.manager1]);
    expect(Cl.prettyPrint(isAuth)).toBe('true');
  });

  it('should allow authorized manager to register employees', () => {
    // Register first employee
    const result1 = simulator.callPublic(
      contractName,
      'register-employee',
      [accounts.employee1],
      accounts.deployer
    );
    expect(result1.success).toBe(true);

    // Register second employee
    const result2 = simulator.callPublic(
      contractName,
      'register-employee',
      [accounts.employee2],
      accounts.deployer
    );
    expect(result2.success).toBe(true);

    // Verify employees are registered
    const emp1Info = simulator.callReadOnly(contractName, 'get-employee-info', [accounts.employee1]);
    expect(Cl.prettyPrint(emp1Info)).toContain('active');
  });

  it('should process batch payment to multiple employees', () => {
    // Setup: register employees
    simulator.callPublic(contractName, 'register-employee', [accounts.employee1], accounts.deployer);
    simulator.callPublic(contractName, 'register-employee', [accounts.employee2], accounts.deployer);
    simulator.callPublic(contractName, 'register-employee', [accounts.employee3], accounts.deployer);

    // Fund contract
    simulator.callPublic(contractName, 'fund-contract', [10000000], accounts.deployer);

    // Execute batch payment
    const payments = [
      { recipient: accounts.employee1, amount: 1000000 },
      { recipient: accounts.employee2, amount: 1500000 },
      { recipient: accounts.employee3, amount: 2000000 },
    ];

    const result = simulator.callPublic(
      contractName,
      'batch-payment',
      [payments],
      accounts.deployer
    );

    expect(result.success).toBe(true);
    
    // Verify nonce incremented
    const nonce = simulator.callReadOnly(contractName, 'get-current-nonce', []);
    expect(Cl.prettyPrint(nonce)).toBe('u1');
  });

  it('should fail when unauthorized user tries to register employee', () => {
    const result = simulator.callPublic(
      contractName,
      'register-employee',
      [accounts.employee1],
      accounts.employee2 // unauthorized
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(101); // err-not-authorized
  });

  it('should fail when trying to register duplicate employee', () => {
    // Register employee first time
    simulator.callPublic(contractName, 'register-employee', [accounts.employee1], accounts.deployer);

    // Try to register again
    const result = simulator.callPublic(
      contractName,
      'register-employee',
      [accounts.employee1],
      accounts.deployer
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(105); // err-already-exists
  });

  it('should track payment nonce correctly', () => {
    // Register employees
    simulator.callPublic(contractName, 'register-employee', [accounts.employee1], accounts.deployer);
    simulator.callPublic(contractName, 'register-employee', [accounts.employee2], accounts.deployer);

    // Initial nonce should be 0
    let nonce = simulator.callReadOnly(contractName, 'get-current-nonce', []);
    expect(Cl.prettyPrint(nonce)).toBe('u0');

    // First payment
    simulator.callPublic(
      contractName,
      'batch-payment',
      [[{ recipient: accounts.employee1, amount: 1000000 }]],
      accounts.deployer
    );

    nonce = simulator.callReadOnly(contractName, 'get-current-nonce', []);
    expect(Cl.prettyPrint(nonce)).toBe('u1');

    // Second payment
    simulator.callPublic(
      contractName,
      'batch-payment',
      [[{ recipient: accounts.employee2, amount: 2000000 }]],
      accounts.deployer
    );

    nonce = simulator.callReadOnly(contractName, 'get-current-nonce', []);
    expect(Cl.prettyPrint(nonce)).toBe('u2');
  });
});