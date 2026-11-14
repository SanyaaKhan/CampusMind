'use strict';
// Sample course so the app can be shown before real material is uploaded.
// It is demo material written for this prototype, not a real Sapienza course pack.
const notes = [
['Lecture 1', `The relational model
A relational database stores data in relations, which we usually call tables. Each table has a fixed set of attributes (columns) and a set of tuples (rows). Every attribute has a domain, the set of values it may take. The order of rows does not matter and there are no duplicate rows in a relation. A schema describes the structure, for example Student(matricola, name, year), while an instance is the actual data at one moment. NULL marks a missing or unknown value and is not the same as zero or an empty string.`],
['Lecture 2', `Keys and integrity constraints
A superkey is a set of attributes that identifies each row uniquely. A candidate key is a minimal superkey: remove any attribute and it stops being unique. One candidate key is chosen as the primary key, and it can never be NULL (entity integrity). A foreign key is a set of attributes that refers to the primary key of another table. Referential integrity says every foreign key value must match an existing row or be NULL. Keys depend on the relational model: you cannot define them without relations, attributes and tuples.`],
['Lecture 3', `Relational algebra
Relational algebra is a set of operators that take relations and return relations. Selection (sigma) keeps the rows that satisfy a condition. Projection (pi) keeps some columns and removes duplicates. The Cartesian product pairs every row of one relation with every row of another. Union, intersection and difference need two relations with the same schema. Because every operator returns a relation, operators can be composed into expressions. Relational algebra is procedural: it says how to compute the result, step by step. It is the foundation for understanding how SQL queries are evaluated.`],
['Lecture 4', `SQL basics: SELECT, FROM, WHERE
SQL is a declarative language: you say what you want, not how to get it. A basic query has the form SELECT columns FROM table WHERE condition. WHERE corresponds to selection in relational algebra and the SELECT list corresponds to projection, except that SQL keeps duplicates unless you write DISTINCT. ORDER BY sorts the result. Comparisons with NULL give UNKNOWN, so you must use IS NULL instead of = NULL. A common exam mistake is to forget that SQL works on bags (multisets), not sets.`],
['Lecture 5', `Joins
A join combines rows from two tables that are related. In relational algebra a theta join is a Cartesian product followed by a selection. The natural join matches on all attributes with the same name. In SQL, INNER JOIN ... ON keeps only the matching pairs. A LEFT OUTER JOIN keeps every row of the left table and fills the right side with NULL when there is no match; RIGHT and FULL outer joins work the same way for the other sides. Joins usually follow foreign keys: Exam JOIN Student ON Exam.matricola = Student.matricola. If you forget the join condition you get the full Cartesian product, which is the most common join mistake.`],
['Lecture 6', `Aggregation and GROUP BY
Aggregate functions compute one value from many rows: COUNT, SUM, AVG, MIN, MAX. GROUP BY splits the rows into groups and computes the aggregates per group. Every column in the SELECT list must either be in the GROUP BY or be inside an aggregate function. WHERE filters rows before grouping, HAVING filters groups after grouping. COUNT(*) counts rows, COUNT(column) ignores NULLs. Typical exam question: the average grade per student, only for students with at least three exams, which needs GROUP BY and HAVING together.`],
['Lecture 7', `Functional dependencies
A functional dependency X -> Y holds when any two rows that agree on X also agree on Y. For example matricola -> name. Dependencies come from the meaning of the data, not from one instance. Armstrong's axioms (reflexivity, augmentation, transitivity) let us derive new dependencies. The closure X+ of a set of attributes is everything X determines; if X+ contains all attributes, X is a superkey. Computing the closure is the standard way to find the candidate keys of a relation, so this topic builds directly on keys.`],
['Lecture 8', `Normalization: 3NF and BCNF
Normalization removes redundancy and the update, insertion and deletion anomalies it causes. A relation is in BCNF if for every non-trivial dependency X -> Y, X is a superkey. It is in 3NF if for every non-trivial dependency X -> Y, X is a superkey or Y is part of some candidate key (a prime attribute). BCNF is stricter than 3NF. To normalize we decompose a relation into smaller ones. A good decomposition is lossless (a join gives back the original data) and, if possible, preserves the dependencies. BCNF decomposition is always lossless but may lose dependencies; 3NF synthesis keeps both properties. You cannot check a normal form without first finding the functional dependencies and the candidate keys.`],
['Lecture 9', `Transactions and ACID
A transaction is a unit of work that must be executed completely or not at all. ACID stands for Atomicity (all or nothing), Consistency (constraints hold before and after), Isolation (concurrent transactions do not interfere) and Durability (committed changes survive failures). COMMIT makes the changes permanent and ROLLBACK undoes them. Without isolation we can get anomalies such as lost update, dirty read and non-repeatable read. A schedule is serializable if its effect equals some serial order of the same transactions.`]
];
const pyq = `Past exam questions (sample)
1. Define candidate key and primary key. Can a relation have more than one candidate key?
2. Given R(A,B,C,D) with A -> B and B -> C, compute the closure of A and find the candidate keys.
3. Is the relation R(A,B,C) with A -> B and B -> C in BCNF? Is it in 3NF? Explain why.
4. Decompose a relation into BCNF and say whether the decomposition preserves the dependencies.
5. Explain the difference between 3NF and BCNF with an example.
6. Write an SQL query for the average grade of each student who passed at least three exams.
7. What is the difference between WHERE and HAVING?
8. Explain the difference between INNER JOIN and LEFT OUTER JOIN with an example.
9. Write a query that lists every student and the exams they took, including students with no exams.
10. Express a join using Cartesian product and selection in relational algebra.
11. What does ACID mean? Explain isolation with an example of an anomaly.
12. What is a lossless decomposition and why does it matter?`;
const syllabus = `Databases: syllabus (sample)
Part 1: the relational model, keys and integrity constraints. Part 2: relational algebra. Part 3: SQL: basic queries, joins, aggregation and GROUP BY. Part 4: database design theory: functional dependencies, normalization (3NF and BCNF). Part 5: transactions and ACID properties.
Exam: written exercises on SQL and normalization, followed by an oral exam on theory. Grades are out of 30; 18 is the pass mark.`;
const tips = `Tips from the professor and older students (sample)
In the oral exam the professor always starts from a definition and then asks "why". Normalization is asked in almost every session. If you cannot compute a closure you will not pass the written part. Practise writing SQL by hand, not only on the computer.`;

exports.files = [
  { name: 'Databases lecture notes (sample)', kind: 'notes', pages: notes.map(([loc, text]) => ({ loc, text })) },
  { name: 'Past exam questions (sample)', kind: 'pyq', pages: [{ loc: 'all sessions', text: pyq }] },
  { name: 'Syllabus (sample)', kind: 'syllabus', pages: [{ loc: 'p. 1', text: syllabus }] },
  { name: 'Exam tips (sample)', kind: 'tips', pages: [{ loc: 'p. 1', text: tips }] }
];
// Used only by offline mode, so the sample course has a sensible map without the live model.
exports.requires = [
  ['Keys and integrity constraints', 'The relational model', 'Keys are defined on relations, attributes and tuples.'],
  ['Relational algebra', 'The relational model', 'The operators take relations as input and output.'],
  ['SQL basics: SELECT, FROM, WHERE', 'Relational algebra', 'WHERE and SELECT correspond to selection and projection.'],
  ['Joins', 'Relational algebra', 'A join is a Cartesian product followed by a selection.'],
  ['Joins', 'Keys and integrity constraints', 'Joins usually follow foreign keys.'],
  ['Joins', 'SQL basics: SELECT, FROM, WHERE', 'JOIN extends the basic SELECT query.'],
  ['Aggregation and GROUP BY', 'SQL basics: SELECT, FROM, WHERE', 'Grouping is added on top of a basic query.'],
  ['Functional dependencies', 'Keys and integrity constraints', 'Closures are used to find candidate keys.'],
  ['Normalization: 3NF and BCNF', 'Functional dependencies', 'Normal forms are defined through dependencies and keys.'],
  ['Transactions and ACID', 'SQL basics: SELECT, FROM, WHERE', 'Transactions group SQL statements into one unit of work.']
];
exports.questionTopics = [
  ['Keys and integrity constraints'], ['Functional dependencies', 'Keys and integrity constraints'],
  ['Normalization: 3NF and BCNF'], ['Normalization: 3NF and BCNF'], ['Normalization: 3NF and BCNF'],
  ['Aggregation and GROUP BY'], ['Aggregation and GROUP BY'], ['Joins'], ['Joins'],
  ['Relational algebra', 'Joins'], ['Transactions and ACID'], ['Normalization: 3NF and BCNF']
];
