"""Gradient boosted trees in plain Python: many small trees, each one fixing what the last ones got wrong."""

from statistics import fmean

ROUNDS = 60
RATE = 0.1
DEPTH = 3
SMALLEST = 8  # fewest examples allowed in a leaf


def fit_trees(rows, answers):
    base = fmean(answers)
    left = [answer - base for answer in answers]
    columns = list(zip(*rows))
    orders = [sorted(range(len(rows)), key=column.__getitem__) for column in columns]
    trees = []

    for _ in range(ROUNDS):
        tree = _grow(columns, orders, left, DEPTH)
        trees.append(tree)
        left = [rest - RATE * _leaf(tree, row) for rest, row in zip(left, rows)]

    return base, trees


def predict(model, row):
    base, trees = model

    return base + RATE * sum(_leaf(tree, row) for tree in trees)


def _leaf(tree, row):
    while isinstance(tree, tuple):
        column, limit, low, high = tree
        tree = low if row[column] <= limit else high

    return tree


def _grow(columns, orders, left, depth):
    """`orders` lists the same examples once per column, sorted by that column."""
    members = orders[0]
    total, count = sum(left[i] for i in members), len(members)
    best = (total * total / count + 1e-9, None, None)

    if depth and count >= 2 * SMALLEST:
        for number, (column, order) in enumerate(zip(columns, orders)):
            running = 0.0

            for taken in range(1, count - SMALLEST + 1):
                here = order[taken - 1]
                running += left[here]

                if taken >= SMALLEST and column[here] < column[order[taken]]:
                    rest = total - running
                    score = running * running / taken + rest * rest / (count - taken)

                    if score > best[0]:
                        best = (score, number, column[here])

    _, number, limit = best

    if number is None:
        return total / count

    column = columns[number]
    low = [[i for i in order if column[i] <= limit] for order in orders]
    high = [[i for i in order if column[i] > limit] for order in orders]

    return number, limit, _grow(columns, low, left, depth - 1), _grow(columns, high, left, depth - 1)
